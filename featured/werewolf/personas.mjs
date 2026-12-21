// Original table personas. `style` steers model players' manner; colours are avatar tints (light, dark).
export const PERSONAS = Object.freeze([
  { name: '林溪', style: '冷静精确，爱引用谁投了谁，句子短', color: ['#2f6db5', '#8ab8f8'] },
  { name: '赵野', style: '直来直去、没耐心，催大家尽快统一票型', color: ['#b4532a', '#f0a05a'] },
  { name: '苏芮', style: '温和圆融，不直接指控，而是追问关键问题', color: ['#2f9461', '#5cc79a'] },
  { name: '陈默', style: '理性分析，喜欢边想边说，用“几种可能的局面”来推理', color: ['#7b55c9', '#b197fc'] },
  { name: '叶蓁', style: '嘴快带点讽刺，最爱抓别人前后矛盾', color: ['#c8406e', '#f06595'] },
  { name: '周敬', style: '认真又有点紧张，被怀疑时会解释得很多', color: ['#8a6d1a', '#e0c060'] },
  { name: '白桦', style: '安静细心，话少，但能注意到小破绽', color: ['#1d7f8c', '#5ccfd9'] },
  { name: '秦朗', style: '有表演欲，敢下大胆的判断并坚持到底', color: ['#a23b3b', '#ff8a80'] },
  { name: '许舟', style: '有条理，习惯按时间线梳理每个人的发言和投票', color: ['#4b5d7a', '#a7b8d6'] },
  { name: '沈翎', style: '好胜、进攻性强，盯住一个嫌疑人猛攻', color: ['#9c2f8f', '#e58ad9'] },
  { name: '陆骁', style: '随和爱开玩笑，容易被有力的论证说服', color: ['#3f7d2c', '#8fd176'] },
  { name: '温言', style: '谨慎，同时保留两种猜测，并说明什么信息会让自己改判', color: ['#6b4f3a', '#d6ad8c'] },
]);

export const YOU = Object.freeze({ name: '你', style: '', color: ['#083a7c', '#8ab8f8'], human: true });

/** Seat → persona. The human (if any) is "你"; AI seats draw personas in a seeded order. */
export function castFor(state, shuffle) {
  const pool = shuffle(PERSONAS.map((_, i) => i), state.seed ^ 0x3917df20);
  let k = 0;
  return state.seats.map(s => (s.id === state.humanSeat ? YOU : PERSONAS[pool[k++]]));
}
