// Original table personas. `style` steers model players and the local bots' wording; colours are
// avatar tints (light, dark).
export const PERSONAS = Object.freeze([
  { name: 'Ada', style: 'precise and dry; cites who voted for whom; short sentences', color: ['#2f6db5', '#8ab8f8'] },
  { name: 'Bruno', style: 'blunt and impatient; pushes the table to commit to a vote', color: ['#b4532a', '#f0a05a'] },
  { name: 'Chloé', style: 'warm and diplomatic; asks pointed questions instead of accusing', color: ['#2f9461', '#5cc79a'] },
  { name: 'Dev', style: 'analytical; thinks out loud in rough odds and possible worlds', color: ['#7b55c9', '#b197fc'] },
  { name: 'Elif', style: 'sharp-tongued and a little sarcastic; enjoys catching contradictions', color: ['#c8406e', '#f06595'] },
  { name: 'Felix', style: 'earnest and slightly nervous; over-explains when doubted', color: ['#8a6d1a', '#e0c060'] },
  { name: 'Hana', style: 'quiet and observant; speaks briefly but notices small slips', color: ['#1d7f8c', '#5ccfd9'] },
  { name: 'Iker', style: 'theatrical; makes bold reads and owns them', color: ['#a23b3b', '#ff8a80'] },
  { name: 'Jonah', style: 'methodical; walks through the timeline of claims and votes', color: ['#4b5d7a', '#a7b8d6'] },
  { name: 'Kira', style: 'competitive and aggressive; presses one suspect hard', color: ['#9c2f8f', '#e58ad9'] },
  { name: 'Leo', style: 'easygoing; jokes a little, tends to side with a strong argument', color: ['#3f7d2c', '#8fd176'] },
  { name: 'Mira', style: 'cautious; keeps two hypotheses open and says what would change her mind', color: ['#6b4f3a', '#d6ad8c'] },
]);

export const YOU = Object.freeze({ name: 'You', style: '', color: ['#083a7c', '#8ab8f8'] });

/** Seat → persona. The human (if any) is "You"; AI seats draw personas in a seeded order. */
export function castFor(state, shuffle) {
  const pool = shuffle(PERSONAS.map((_, i) => i), state.seed ^ 0x3917df20);
  let k = 0;
  return state.seats.map(s => (s.id === state.humanSeat ? YOU : PERSONAS[pool[k++]]));
}
