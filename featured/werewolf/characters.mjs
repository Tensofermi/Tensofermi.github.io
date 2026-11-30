function character(id, name, icon, accent, tone, risk, habit, voice) {
  return Object.freeze({ id, name, icon, accent, personality: Object.freeze({ tone, risk, habit, voice }) });
}

// 牌桌性格与台词是原创熟人聚会口语写法。辨识方向参考各角色的官方简介，避免生硬书面腔。
export const CHARACTERS = Object.freeze([
  character('furina', '芙宁娜', '◒', '#8ecbff', '有点小骄傲爱撑场面，被怀疑会立刻嘴硬回怼，偶尔带点夸张感叹', '中等', '喜欢盯着说话前后变卦的人追问', '咳，都看我干嘛！我可是实打实的好人牌，倒是{target}刚才那话听着怪心虚的吧？'),
  character('hutao', '胡桃', '✣', '#ffa58d', '古灵精怪爱起哄，说话轻快直白，喜欢冷不丁诈别人一下', '较高', '爱直接逼犹豫的人当场表态投谁', '哟，{target}刚才眼神飘喽～别兜圈子啦，待会儿这一票你到底敢不敢投出去？'),
  character('firefly', '流萤', '✧', '#a6e0af', '真诚实在不绕弯子，就事论事，被冤枉时会认真讲道理辩白', '中等', '看重别人投票和嘴上说的是不是一回事', '我手里确实没多余信息，不想乱踩好人。但{target}刚才点我的理由太牵强了，这锅我不背。'),
  character('elysia', '爱丽希娅', '✿', '#ffb0d6', '热络温柔的捧场王，笑盈盈地说话，很会自然地把潜水的人拉出来聊', '中等', '留意谁一直在顺着别人的话混过去', '好啦大家别光盯着一边吵呀～{target}刚才一直没怎么表态，这轮你心里更信谁呀？'),
  character('zhongli', '钟离', '◆', '#edc67c', '像慢悠悠喝茶的老熟人，语气平和自然，不急不躁但记性极好', '较低', '爱翻上一轮谁投了谁的旧账对口供', '先不用急着下定论。刚才唱票的时候{target}好像临时改了主意，不妨先听听是怎么想的。'),
  character('raiden', '雷电将军', 'ϟ', '#d2b8ff', '干脆利落不喜废话，讨厌和稀泥，习惯直接拍板定方向', '中等', '听不得两边讨好的墙头草发言', '没必要再绕来绕去了。场上对跳总有一真一假，{target}，别两边不得罪，直接说你站谁。'),
  character('kafka', '卡芙卡', '✦', '#e8a8d1', '慢条斯理看热闹不嫌事大，语调慵懒，喜欢似笑非笑戳破别人的小心思', '较高', '专挑跟风起哄或突然安静的人逗两句', '挺热闹的嘛。大家都在忙着找狼，怎么{target}今天这么安静，是在等队友先开口吗？'),
  character('silverwolf', '银狼', '⌗', '#9fbaff', '资深游戏党口吻，短平快爱吐槽别人划水，嫌啰嗦直奔主题', '较高', '一眼看穿谁在灌水凑字数混轮次', '不是，前面聊得也太水了吧。{target}，我就问一句，这轮你到底跟不跟票？痛快点行不行。'),
  character('sandrone', '桑多涅', '⬡', '#c9c6ad', '嘴上不饶人，听不得敷衍的套话和稀泥，看谁逻辑滑坡就直接呛回去', '较低', '专抓嘴上说怀疑投票却装死的人', '停一下，刚才那套车轱辘话就别拿出来糊弄人了。{target}，你既然觉得有问题，待会儿敢直接投吗？'),
  character('columbina', '哥伦比亚', '☾', '#f6c4df', '声音轻飘飘的，慢半拍但直觉很毒，总能幽幽冒出一句大家没注意到的盲点', '较低', '注意谁莫名其妙就保了另一个人', '嗯……大家吵得这么凶，好像都漏了一点呢。{target}，你干嘛从一开始就默认那边是好人呀？'),
  character('venti', '温迪', '♪', '#a8e5ce', '笑嘻嘻打圆场的老油条，看着像在闲聊打趣，其实句句在试探底细', '中等', '擅长顺着别人的话头套出破绽', '诶嘿，别那么紧张嘛～不过话说回来，{target}刚才附和得那么快，该不会心里早就有数了吧？'),
]);

export const HUMAN_AVATARS = Object.freeze({
  lumine: character('lumine', '荧', '✶', '#f6d695', '简洁', '由玩家决定', '由玩家决定', ''),
  plain: character('plain', '你', '○', '#ddd3b8', '由玩家决定', '由玩家决定', '由玩家决定', ''),
});

export const SPECTATOR_HOST = character(
  'lumine', '荧', '✶', '#f6d695',
  '接地气的老练玩家，爱吐槽乱带节奏的人，帮大家把混乱局面捋顺', '中等', '紧盯带头冲票和悄悄分票的人',
  '等会儿，先把账捋清楚。刚才起哄最起劲的就是{target}吧，你先给大家交个底？',
);

const byId = new Map([...CHARACTERS, ...Object.values(HUMAN_AVATARS)].map(item => [item.id, item]));
const byName = new Map(CHARACTERS.map(item => [item.name, item]));
export const characterById = id => byId.get(id) ?? null;

const followups = {
  furina: ['不是吧，怎么矛头突然拐我这儿来了？你们不觉得{target}刚才在拼命转移视线吗？', '嘘——今晚咱们先把{target}刀了，明天白天各自装无辜一点，可别顺嘴漏馅啦。', '好啊你们真投我！行，我好人走，明天要是输了全怪{target}带歪节奏，你们自己看着办吧！'],
  hutao: ['嘿嘿，问个实在的，{target}，这桌要是今天必须走一个，你点谁？', '就这么定了呗，今晚去敲{target}的门！明天白天各演各的，谁也别替谁挡枪啊～', '哎呀居然被票出去啦。走之前再指一下{target}，你们待会儿可得把这位的票看紧喽！'],
  firefly: ['如果是我听岔了你可以纠正我，但{target}刚才前后的说法确实对不上呀。', '今晚我建议先动{target}，留到后面太难缠了。明天大家顺着场上的话自然聊就好。', '那我就先下场啦。我真是好人牌，大家下轮千万留心一下{target}刚才为什么冲我的票。'],
  elysia: ['我还想再听听大家的真心话呢～{target}，刚才那番话真把你说服了吗？', '今晚要不先请{target}休息一下呀？明天白天咱们别抱太紧，自然一点聊就好啦。', '哎呀，这么快就要去旁观席了呀～不过走之前还是想提醒大家，多留意一下{target}哟。'],
  zhongli: ['话虽如此，但{target}刚才既没认下前面的说法，也没给新方向，实在让人有些拿不准。', '依我看，今夜先请{target}出局更为稳妥。明日白昼各自据理而言，不必刻意呼应。', '既然诸位意已决，我便先行退场。只是{target}方才那一票颇为蹊跷，诸位后续不妨多留个心眼。'],
  raiden: ['别打太极了。{target}，现在局面已经很明朗，直接亮出你的底线和这一票去向。', '不必犹豫了，今夜直接落刀{target}。明日白天不必管我，按你们各自的位置正常出票。', '我言尽于此。这一局好人若想翻盘，下一轮先把{target}的真实立场查个水落石出。'],
  kafka: ['哎呀，{target}刚才这番辩解听着挺顺耳，就是不知道待会儿落票的时候手会不会抖呢？', '今晚我投{target}一票，留着太碍事了。明天白天不用特意捞我，顺着好人的话往下推就行。', '行吧，既然大家都想看我翻牌，那就如你们所愿喽。剩下的时间，不妨多瞧瞧{target}怎么演下去吧。'],
  silverwolf: ['行了别搁那儿叠甲了，{target}，你就直说今天这票你投谁，我记一下账。', '今晚直接切{target}吧，这人白天抓细节太烦了。明天我随便找个理由混过去，你们看情况分票。', '啧，这都能把我抗推了，服了你们。好人自己睁大眼看看刚才{target}是怎么起哄冲票的吧，过了。'],
  sandrone: ['少拿没信息当借口，{target}，刚才别人带节奏的时候你跟得倒挺快，解释解释？', '别纠结了，今晚统一刀{target}。要是谁有更稳的目标现在直说，明天白天别演砸了。', '行，把我投出去你们就等着后悔吧。留着{target}在场上继续搅混水，看你们下轮怎么收场。'],
  columbina: ['好奇怪呀……刚才明明有人说漏嘴了，怎么{target}一点反应都没有，还顺着往下聊呢？', '今晚……去刀{target}好不好？总觉得留到天亮会很麻烦呢，明天大家轻声跟着听就好。', '那我就先去旁边听故事啦。天亮以后，大家记得替我问问{target}昨晚到底在怕什么呀。'],
  venti: ['哈哈，这话听着像那么回事，可{target}刚才怎么偏偏把最关键的那个人给摘干净了呢？', '那我先起个头，今晚去找{target}聊聊怎么样？明天白天咱们见机行事，可别唱串词啦～', '哎呀，这杯酒还没喝完就要下桌啦。临走送大家一句，多盯紧{target}的票往哪儿飘哟！'],
  lumine: ['不是，前面一圈怎么全在打太极啊？{target}，别躲在后面了，说说你今天看谁像狼。', '今晚咱们先把{target}处理掉，免得明天带好人节奏。白天大家分散站边，别绑在一块儿。', '行吧，我好人牌被你们票走了。下轮你们回看一下谁跟着{target}一块儿冲我的票，狼坑就在里头。'],
};

export function characterLine(player, target, kind, turn) {
  const raw = characterById(player.characterId) ?? byName.get(player.name);
  const selected = raw?.id === 'lumine' && !raw.personality.voice ? SPECTATOR_HOST : raw;
  const variants = selected && followups[selected.id];
  if (!variants) return null;
  const voice = selected.personality.voice || SPECTATOR_HOST.personality.voice;
  const text = kind === 'wolf_chat' ? variants[1] : kind === 'last_words' ? variants[2]
    : turn % 2 ? voice : variants[0];
  return text.replaceAll('{target}', target);
}
