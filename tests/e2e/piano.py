"""Grand Piano: tuning of the recordings, pitch of all 88 keys, and playing it in the browser.

    python piano.py                 # all tests against a local server
    E2E_WRITE_TUNING=1 python piano.py --only tuning   # re-measure and rewrite samples/tuning.json

No API key and no network beyond the site itself.
"""
from __future__ import annotations

import json
import os

from harness import ROOT, OUT, Report, Watch, overflow, run

PAGE = "/featured/piano/index.html"
TUNING = ROOT / "featured/piano/samples/tuning.json"

MEASURE_SAMPLES = """async () => {
  const { measureChannels } = await import('./pitch.mjs');
  const { SAMPLE_NOTES, sampleFile, frequency } = await import('./keys.mjs');
  const ctx = new OfflineAudioContext(2, 1, 44100);
  const out = {};
  for (const m of SAMPLE_NOTES) {
    const buf = await ctx.decodeAudioData(await (await fetch('samples/' + sampleFile(m))).arrayBuffer());
    const chans = [...Array(buf.numberOfChannels).keys()].map((c) => buf.getChannelData(c));
    const r = measureChannels(chans, buf.sampleRate, frequency(m));
    out[m] = { cents: Math.round(r.cents * 100) / 100, partials: r.partials, spread: Math.round(r.spread * 100) / 100 };
  }
  return out;
}"""

# Every key through the same path the page uses: nearest recording, playbackRate from sampleFor().
RENDER_KEYS = """async ({ centsOff, step }) => {
  const { measureChannels } = await import('./pitch.mjs');
  const { MIDI_NOTES, sampleFile, sampleFor, frequency } = await import('./keys.mjs');
  const rate = 44100, ctx0 = new OfflineAudioContext(2, 1, rate);
  const buffers = {};
  const out = [];
  for (const midi of MIDI_NOTES.filter((m, i) => i % step === 0 || m === 108)) {
    const { sample, rate: playback } = sampleFor(midi, { centsOff });
    buffers[sample] ??= await ctx0.decodeAudioData(await (await fetch('samples/' + sampleFile(sample))).arrayBuffer());
    const seconds = Math.min(3.2, Math.max(1.0, 60 / frequency(midi)));
    const ctx = new OfflineAudioContext(2, Math.floor(rate * seconds), rate);
    const src = ctx.createBufferSource();
    src.buffer = buffers[sample];
    src.playbackRate.value = playback;
    src.connect(ctx.destination);
    src.start();
    const res = await ctx.startRendering();
    const r = measureChannels([res.getChannelData(0), res.getChannelData(1)], rate, frequency(midi));
    out.push({ midi, cents: Math.round(r.cents * 100) / 100, partials: r.partials });
  }
  return out;
}"""


def open_piano(browser, base, viewport=None):
    page = browser.new_page(viewport=viewport or {"width": 1400, "height": 860})
    watch = Watch(page)
    page.goto(base + PAGE)
    page.wait_for_function("window.__piano", timeout=60000)
    page.wait_for_function("document.getElementById('load').dataset.state === 'ready' || document.getElementById('load').hidden", timeout=120000)
    return page, watch


def test_tuning(browser, base, r: Report):
    page, watch = open_piano(browser, base)
    measured = {int(k): v for k, v in page.evaluate(MEASURE_SAMPLES).items()}
    (OUT / "piano-tuning-measured.json").write_text(json.dumps(measured, indent=1))
    if os.environ.get("E2E_WRITE_TUNING"):
        TUNING.write_text(json.dumps({
            "about": "How far each recording's first partial sits from equal temperament (A4 = 440 Hz), in cents. "
                     "Measured by tests/e2e/piano.py: Hann-windowed FFT, partial series fitted for string stiffness, "
                     "per stereo channel. The page subtracts these offsets when it resamples.",
            "centsOff": {str(m): v["cents"] for m, v in sorted(measured.items())},
        }, indent=1, ensure_ascii=False) + "\n")
        r.check("tuning.json rewritten", True, str(TUNING.relative_to(ROOT)))
    stored = {int(k): v for k, v in json.loads(TUNING.read_text())["centsOff"].items()}
    worst = max(abs(measured[m]["cents"] - stored[m]) for m in measured)
    r.check("tuning.json matches a fresh measurement", worst < 0.5, f"largest difference {worst:.2f} cents")
    page.close()


def test_pitch(browser, base, r: Report):
    page, watch = open_piano(browser, base)
    stored = json.loads(TUNING.read_text())["centsOff"]
    corrected = page.evaluate(RENDER_KEYS, {"centsOff": stored, "step": 1})
    raw = page.evaluate(RENDER_KEYS, {"centsOff": {}, "step": 1})
    (OUT / "piano-pitch.json").write_text(json.dumps({"corrected": corrected, "raw": raw}, indent=1))
    worst = max(corrected, key=lambda x: abs(x["cents"]))
    worst_raw = max(raw, key=lambda x: abs(x["cents"]))
    # A recording's pitch is only defined to a few cents: its three unison strings beat against each
    # other, and the two microphones hear them differently. The thresholds allow for that.
    r.check("all 88 keys within ±5 cents of equal temperament", abs(worst["cents"]) <= 5,
            f"worst MIDI {worst['midi']} at {worst['cents']:+.2f} cents (uncorrected recordings: worst MIDI {worst_raw['midi']} at {worst_raw['cents']:+.2f})")
    mid = [x for x in corrected if 36 <= x["midi"] <= 96]
    worst_mid = max(abs(x["cents"]) for x in mid)
    r.check("C2–C7 within ±2 cents", worst_mid <= 2, f"worst {worst_mid:.2f} cents")
    median = sorted(abs(x["cents"]) for x in corrected)[len(corrected) // 2]
    r.check("median key within ±0.5 cents", median <= 0.5, f"median {median:.2f} cents")
    a4 = next(x for x in corrected if x["midi"] == 69)
    r.check("A4 plays 440 Hz", abs(a4["cents"]) <= 0.5, f"{440 * 2 ** (a4['cents'] / 1200):.2f} Hz")
    page.close()


def key_point(page, midi):
    return page.evaluate("""(midi) => {
      const p = window.__piano, k = p.piano.keys.get(midi);
      k.mesh.geometry.computeBoundingBox();
      const bb = k.mesh.geometry.boundingBox, v = bb.getCenter(bb.min.clone());
      v.y = bb.max.y; v.z = bb.max.z - 0.02;            // near the front of the key's top
      k.mesh.localToWorld(v); v.project(p.camera);
      const c = document.querySelector('.pn-canvas').getBoundingClientRect();
      return { x: c.left + (v.x + 1) / 2 * c.width, y: c.top + (1 - v.y) / 2 * c.height };
    }""", midi)


def test_play(browser, base, r: Report):
    page, watch = open_piano(browser, base)
    r.check("all 30 recordings load", page.evaluate("__piano.sound.buffers.size") == 30)
    page.evaluate("window.__played = []; { const f = __piano.sound.noteOn; __piano.sound.noteOn = function (m, v) { window.__played.push(m); return f.call(this, m, v); }; } null")
    pt = key_point(page, 60)
    page.mouse.move(pt["x"], pt["y"])
    page.mouse.down()
    page.wait_for_timeout(120)
    held = page.evaluate("({pressed: __piano.pressed, voice: __piano.sound.voices.has(60), angle: __piano.piano.keys.get(60).pivot.rotation.x, text: document.getElementById('note-name').textContent + ' ' + document.getElementById('note-freq').textContent})")
    r.check("clicking middle C plays it", held["pressed"] == [60] and held["voice"], held["text"])
    r.check("the key goes down", held["angle"] > 0.02, f"{held['angle']:.4f} rad")
    end = key_point(page, 67)
    page.mouse.move(end["x"], end["y"], steps=14)
    page.wait_for_timeout(80)
    played = page.evaluate("window.__played")
    page.mouse.up()
    page.wait_for_timeout(200)
    r.check("dragging from C4 to G4 plays C D E F G", played == [60, 62, 64, 65, 67], str(played))
    r.check("releasing lets every key up", page.evaluate("__piano.pressed.length") == 0)

    page.keyboard.down("Space")
    page.keyboard.press("KeyA")
    page.wait_for_timeout(150)
    sus = page.evaluate("({sustain: __piano.sound.sustain, ringing: __piano.sound.voices.has(60)})")
    page.keyboard.up("Space")
    page.wait_for_timeout(100)
    r.check("computer key A plays C4 and Space holds it", sus["sustain"] and sus["ringing"])
    r.check("releasing Space damps it", not page.evaluate("__piano.sound.voices.has(60)"))

    for view in ["concert", "strings", "waterfall", "player"]:
        page.evaluate(f"__piano.setView('{view}', {{instant: true}})")
        page.wait_for_timeout(250)
    page.evaluate("__piano.setView('waterfall', {instant: true})")
    page.keyboard.press("KeyD")
    page.wait_for_timeout(300)
    r.check("waterfall draws the notes", page.evaluate("__piano.roll.group.children.at(-1).count") > 0)
    r.check("no page errors", not watch.errors, "; ".join(watch.errors[:3]))
    page.close()

    page, watch = open_piano(browser, base, {"width": 390, "height": 844})
    r.check("mobile: no horizontal overflow", overflow(page) <= 1, f"{overflow(page)} px")
    r.check("mobile: no page errors", not watch.errors, "; ".join(watch.errors[:3]))
    page.close()


TESTS = {"tuning": test_tuning, "pitch": test_pitch, "play": test_play}


def main(browser, base, only):
    results = []
    for name, fn in TESTS.items():
        if only and name not in only:
            continue
        print(f"== {name}", flush=True)
        r = Report(name)
        try:
            fn(browser, base, r)
        except Exception as e:
            r.check("ran without an exception", False, str(e)[:400])
        results.append(r.summary())
    return all(results)


if __name__ == "__main__":
    run(main)
