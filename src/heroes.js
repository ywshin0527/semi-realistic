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
  viper: {
    id: 'viper', name: '바이퍼', role: '정찰', color: '#9be15d', icon: 'V',
    lore: '전장의 정보는 그녀의 손끝에서 시작된다. 연막과 독으로 적의 시야를 지운다.',
    hp: 185, speed: 6.5, radius: 0.4, height: 1.76, scale: 0.97,
    body: { main: 0x5e6c4a, pants: 0x4c5040, accent: 0x9be15d, gear: 0x6a6e52, skin: 0xd9a582, hair: 0x5a3a22, hairStyle: 'ponytail', female: true, extra: 'cap', bulk: 0.9, shoulders: 0.9, sleeves: 'long' },
    weapon: {
      name: 'S-12 소음 카빈', type: 'hitscan', damage: 20, headMult: 1.8, rate: 9.5, mag: 28, reload: 1.7,
      spread: 0.01, spreadMove: 0.024, pellets: 1, range: 110, falloff: [28, 65, 0.6], zoom: 1.5, recoil: 0.009, auto: true,
      sound: 'carbine', model: 'carbine',
    },
    abilities: {
      q: { name: '정찰 펄스', cd: 11, desc: '40m 안의 적 위치를 5초간 팀 전체에 드러낸다.' },
      e: { name: '연막탄', cd: 12, desc: '9초간 시야를 완전히 가리는 연막을 던진다.' },
      r: { name: '독가스', cost: 100, desc: '조준 지점에 6초간 초당 28 피해의 독구름을 퍼뜨린다.' },
    },
  },
  ghost: {
    id: 'ghost', name: '고스트', role: '암살', color: '#d0d6e0', icon: 'G',
    lore: '이름도, 기록도 없는 요원. 섬광과 함께 나타나 한 발로 끝낸다.',
    hp: 170, speed: 6.7, radius: 0.4, height: 1.82, scale: 1.0,
    body: { main: 0x3a3e46, pants: 0x2e3036, accent: 0xd0d6e0, gear: 0x474a50, skin: 0xd8a986, hair: 0x18120e, hairStyle: 'short', extra: 'scarf', bulk: 0.97, shoulders: 1.0, sleeves: 'long' },
    weapon: {
      name: '팬텀 지정사수소총', type: 'hitscan', damage: 46, headMult: 2.1, rate: 3.6, mag: 12, reload: 1.9,
      spread: 0.006, spreadMove: 0.03, pellets: 1, range: 180, falloff: [50, 120, 0.75], zoom: 2.4, recoil: 0.03, auto: false,
      sound: 'dmr', model: 'dmr', scope: true,
    },
    abilities: {
      q: { name: '섬광 이동', cd: 6, desc: '바라보는 방향으로 최대 9m 순간이동한다.' },
      e: { name: '섬광탄', cd: 11, desc: '터지는 방향을 보던 적의 눈을 2.5초간 멀게 한다.' },
      r: { name: '처형 표식', cost: 100, desc: '7초간 피해 60% 증가, 탄 퍼짐 없음.' },
    },
  },
  bolt: {
    id: 'bolt', name: '볼트', role: '중화기', color: '#e0c040', icon: 'B',
    lore: '탄약 상자 위에서 잠드는 남자. 화력이 곧 방어라고 믿는다.',
    hp: 280, speed: 5.4, radius: 0.5, height: 1.95, scale: 1.1,
    body: { main: 0x77704f, pants: 0x5a5540, accent: 0xe0c040, gear: 0x6e6a4c, skin: 0xc8946c, hair: 0x2a1c12, hairStyle: 'short', beard: true, extra: 'beanie', bulk: 1.14, shoulders: 1.1, sleeves: 'rolled' },
    weapon: {
      name: 'M-60R 경기관총', type: 'hitscan', damage: 15, headMult: 1.6, rate: 11, mag: 100, reload: 3.4,
      spread: 0.02, spreadMove: 0.045, pellets: 1, range: 100, falloff: [25, 60, 0.55], zoom: 1.3, recoil: 0.011, auto: true,
      sound: 'lmg', model: 'lmg',
    },
    abilities: {
      q: { name: '근접 지뢰', cd: 6, desc: '적이 다가오면 터지는 지뢰를 설치한다. 110 피해 (최대 3개)' },
      e: { name: '보급 상자', cd: 14, desc: '주변 아군의 탄약을 채우고 50 회복시킨다.' },
      r: { name: '자동 포탑', cost: 100, desc: '14초간 적을 자동으로 사격하는 포탑을 설치한다.' },
    },
  },
  nova: {
    id: 'nova', name: '노바', role: '에너지', color: '#5ec8ff', icon: 'N',
    lore: '실험 무기 개발자. 자신이 만든 레일건의 첫 번째 사용자이자 최고의 사용자.',
    hp: 190, speed: 6.2, radius: 0.41, height: 1.74, scale: 0.97,
    body: { main: 0x46607a, pants: 0x33404e, accent: 0x5ec8ff, gear: 0x4a5a6c, skin: 0xe2b090, hair: 0xd8c8b0, hairStyle: 'bob', female: true, extra: 'earpiece', bulk: 0.88, shoulders: 0.9, sleeves: 'long' },
    weapon: {
      name: '아크 레일건', type: 'hitscan', damage: 88, headMult: 1.7, rate: 0.85, mag: 4, reload: 2.2,
      spread: 0.004, spreadMove: 0.02, pellets: 1, range: 220, falloff: null, zoom: 2.0, recoil: 0.05, auto: false, pierceAll: true, tracer: 0x5ec8ff,
      sound: 'rail', model: 'railgun', scope: true,
    },
    abilities: {
      q: { name: '에너지 보호막', cd: 12, desc: '5초간 150 피해를 흡수하는 보호막을 두른다.' },
      e: { name: '중력탄', cd: 12, desc: '착탄 지점으로 적을 끌어당기고 35 피해를 준다.' },
      r: { name: '궤도 레이저', cost: 100, desc: '조준 지점에 4초간 초당 70 피해의 레이저를 내리꽂는다.' },
    },
  },
  hound: {
    id: 'hound', name: '하운드', role: '사냥꾼', color: '#c87a3a', icon: 'H',
    lore: '야생에서 자란 추적자. 한 번 노린 사냥감은 놓치지 않는다.',
    hp: 200, speed: 6.6, radius: 0.43, height: 1.84, scale: 1.02,
    body: { main: 0x7c5c3e, pants: 0x4e4234, accent: 0xc87a3a, gear: 0x665440, skin: 0xc28a62, hair: 0x2a1a10, hairStyle: 'long', beard: true, extra: 'scarf', bulk: 1.02, shoulders: 1.03, sleeves: 'rolled' },
    weapon: {
      name: '헌터 석궁', type: 'projectile', projectile: 'bolt', damage: 78, headMult: 2.0, speed: 75, splash: 0, splashRadius: 0,
      rate: 1.3, mag: 6, reload: 1.8, spread: 0.0, spreadMove: 0.0, pellets: 1, zoom: 1.8, recoil: 0.03, auto: false,
      sound: 'crossbow', model: 'crossbow',
    },
    abilities: {
      q: { name: '갈고리', cd: 7, desc: '조준한 곳으로 갈고리를 걸어 빠르게 날아간다.' },
      e: { name: '사냥 표식', cd: 12, desc: '전방 30m 적에게 표식: 6초간 위치 노출, 받는 피해 25% 증가.' },
      r: { name: '야수 본능', cost: 100, desc: '8초간 이동·연사 30% 증가, 준 피해의 40% 흡혈.' },
    },
  },
};

export const HERO_IDS = Object.keys(HEROES);

export const BOT_NAMES = ['송골매', '바람', '철갑', '번개', '그늘', '여우', '호랑이', '까마귀', '은하', '파도', '들꽃', '노을', '돌풍', '해일', '독수리', '달빛'];
