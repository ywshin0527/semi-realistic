// 영웅 정의 - 모든 수치는 여기서 조정
// weapon.type: 'hitscan' | 'projectile'
export const HEROES = {
  raven: {
    id: 'raven', name: '레이븐', role: '돌격', color: '#3fa9ff', icon: 'R',
    lore: '전직 특수부대 정찰병. 빠른 기동과 꾸준한 화력으로 전선을 밀어붙인다.',
    hp: 200, speed: 6.4, radius: 0.42, height: 1.8, scale: 1.0,
    body: { main: 0x39424f, pants: 0x3b3f36, accent: 0x3fa9ff, gear: 0x4a4f45, skin: 0xd9ab8a, hair: 0x3d2817, hairStyle: 'short', extra: 'visor', bulk: 1.0, shoulders: 1.0, sleeves: 'long' },
    weapon: {
      name: 'VX-9 돌격소총', type: 'hitscan', damage: 19, headMult: 1.8, rate: 10, mag: 30, reload: 1.6,
      spread: 0.012, spreadMove: 0.028, pellets: 1, range: 120, falloff: [30, 70, 0.6], zoom: 1.35, recoil: 0.012, auto: true,
      sound: 'rifle', model: 'rifle',
    },
    abilities: {
      q: { name: '전술 대시', cd: 5, desc: '바라보는 방향으로 빠르게 돌진한다.' },
      e: { name: '파편 수류탄', cd: 9, desc: '튕기는 수류탄을 던져 넓은 범위에 최대 90 피해.' },
      r: { name: '오버드라이브', cost: 100, desc: '6초간 연사 속도 60% 증가, 탄약 무한, 이동 속도 20% 증가.' },
    },
  },
  titan: {
    id: 'titan', name: '타이탄', role: '탱커', color: '#f0a030', icon: 'T',
    lore: '중장갑 공병. 즉석에서 방벽을 세우고 적진을 정면으로 돌파한다.',
    hp: 320, speed: 5.5, radius: 0.52, height: 2.0, scale: 1.14,
    body: { main: 0x5a5046, pants: 0x4a4238, accent: 0xf0a030, gear: 0x55503f, skin: 0xb8855f, hair: 0x231a13, hairStyle: 'short', beard: true, extra: 'shoulders', bulk: 1.16, shoulders: 1.12, sleeves: 'rolled' },
    weapon: {
      name: '브리처 산탄총', type: 'hitscan', damage: 9, headMult: 1.5, rate: 1.4, mag: 6, reload: 2.0,
      spread: 0.075, spreadMove: 0.085, pellets: 11, range: 40, falloff: [8, 22, 0.35], zoom: 1.15, recoil: 0.05, auto: true,
      sound: 'shotgun', model: 'shotgun',
    },
    abilities: {
      q: { name: '방벽 건설', cd: 7, desc: '눈앞에 400 내구도의 방벽을 즉시 세운다. (최대 3개)' },
      e: { name: '충격파', cd: 9, desc: '전방의 적을 밀쳐내고 45 피해를 준다.' },
      r: { name: '요새화', cost: 100, desc: '7초간 받는 피해 60% 감소, 초당 25 회복, 산탄총 탄약 무한.' },
    },
  },
  mira: {
    id: 'mira', name: '미라', role: '저격', color: '#b06bff', icon: 'M',
    lore: '그림자 속의 명사수. 한 발로 전황을 바꾸고 사라진다.',
    hp: 150, speed: 6.2, radius: 0.4, height: 1.75, scale: 0.97,
    body: { main: 0x2b2733, pants: 0x25232b, accent: 0xb06bff, gear: 0x34303b, skin: 0xe8bea0, hair: 0x241820, hairStyle: 'ponytail', female: true, extra: 'hood', bulk: 0.88, shoulders: 0.9, sleeves: 'long' },
    weapon: {
      name: '나이트폴 저격소총', type: 'hitscan', damage: 85, headMult: 2.0, rate: 0.8, mag: 5, reload: 2.2,
      spread: 0.035, spreadMove: 0.06, scopedSpread: 0.0, pellets: 1, range: 250, falloff: null, zoom: 3.5, scope: true, recoil: 0.06, auto: false,
      sound: 'sniper', model: 'sniper',
    },
    abilities: {
      q: { name: '그림자 은신', cd: 12, desc: '4초간 투명해진다. 공격하면 해제된다.' },
      e: { name: '도약', cd: 6, desc: '앞으로 높이 뛰어오른다.' },
      r: { name: '관통탄', cost: 100, desc: '다음 3발이 적을 관통하며 150 피해를 준다.' },
    },
  },
  sol: {
    id: 'sol', name: '솔', role: '지원', color: '#3fe08a', icon: 'S',
    lore: '야전 의무관. 팀을 살려두는 것이 가장 강한 공격이라 믿는다.',
    hp: 180, speed: 6.3, radius: 0.4, height: 1.78, scale: 0.98,
    body: { main: 0xd9dcd6, pants: 0x5a6470, accent: 0x3fe08a, gear: 0x4d5a52, skin: 0xa87454, hair: 0x1c1410, hairStyle: 'bun', female: true, extra: 'pack', bulk: 0.92, shoulders: 0.92, sleeves: 'short' },
    weapon: {
      name: '펄스 기관단총', type: 'hitscan', damage: 11, headMult: 1.6, rate: 14, mag: 42, reload: 1.4,
      spread: 0.02, spreadMove: 0.035, pellets: 1, range: 70, falloff: [15, 40, 0.5], zoom: 1.25, recoil: 0.008, auto: true,
      sound: 'smg', model: 'smg',
    },
    abilities: {
      q: { name: '치유 파동', cd: 9, desc: '자신과 주변 아군을 70 회복시킨다.' },
      e: { name: '가속 신호', cd: 12, desc: '자신과 주변 아군의 이동 속도를 4초간 40% 높인다.' },
      r: { name: '생명의 장', cost: 100, desc: '8초간 유지되는 치유 지대를 만든다. 아군 초당 40 회복.' },
    },
  },
  blaze: {
    id: 'blaze', name: '블레이즈', role: '폭파', color: '#ff5a3c', icon: 'B',
    lore: '폭발물 처리반 출신. 지금은 폭발물을 처리하는 대신 만든다.',
    hp: 210, speed: 6.0, radius: 0.44, height: 1.82, scale: 1.02,
    body: { main: 0x4a3a30, pants: 0x3a332c, accent: 0xff5a3c, gear: 0x3d3a35, skin: 0x9a6a4e, hair: 0x3a2414, hairStyle: 'short', beard: true, extra: 'tank', bulk: 1.05, shoulders: 1.04, sleeves: 'rolled' },
    weapon: {
      name: '헬캣 로켓런처', type: 'projectile', projectile: 'rocket', damage: 70, splash: 55, splashRadius: 3.2, speed: 42,
      rate: 1.15, mag: 4, reload: 2.1, spread: 0.0, spreadMove: 0.0, pellets: 1, zoom: 1.2, recoil: 0.05, auto: true,
      sound: 'rocket', model: 'launcher',
    },
    abilities: {
      q: { name: '로켓 점프', cd: 7, desc: '발밑을 폭파해 높이 날아오른다.' },
      e: { name: '화염 지대', cd: 11, desc: '착탄 지점에 5초간 불타는 지대를 만든다. 초당 30 피해.' },
      r: { name: '집중 포격', cost: 100, desc: '조준 지점에 로켓 10발을 쏟아붓는다.' },
    },
  },
};

export const HERO_IDS = Object.keys(HEROES);

export const BOT_NAMES = ['송골매', '바람', '철갑', '번개', '그늘', '여우', '호랑이', '까마귀', '은하', '파도', '들꽃', '노을', '돌풍', '해일', '독수리', '달빛'];
