# 빈실사풍 · Semi-Realistic

three.js **WebGPU** 렌더러(`three/webgpu`)로 만든 브라우저 히어로 FPS입니다.
WebGPU를 지원하지 않는 브라우저에서는 자동으로 WebGL2로 전환됩니다. `?webgl=1`을 붙이면 WebGL2로 강제 실행합니다.

## 실행
```bash
npm install
npm run dev        # 개발 서버
npm run build      # dist/ 에 정적 파일 생성
npm start          # 빌드 결과 미리보기 ($PORT 사용)
```

## 게임
- 모드: 팀 데스매치 4 vs 4 (30킬 / 6분), 개인전 난투 (20킬 / 5분) — 봇 난이도 3단계
- 영웅 5명 (각자 무기 + Q/E 스킬 + 궁극기)
  - **레이븐** 돌격 · 돌격소총 / 대시, 수류탄, 오버드라이브
  - **타이탄** 탱커 · 산탄총 / 방벽 건설, 충격파, 요새화
  - **미라** 저격 · 저격소총(조준경) / 은신, 도약, 관통탄
  - **솔** 지원 · 기관단총 / 치유 파동, 가속, 생명의 장
  - **블레이즈** 폭파 · 로켓런처 / 로켓 점프, 화염 지대, 집중 포격
- 맵: 중앙 요새, 건물 4채(옥상 경사로), 컨테이너, 점프 패드, 회복 아이템

## 조작
- PC: WASD 이동, 마우스 조준, 좌클릭 사격, 우클릭 조준, Space 점프, Shift 달리기, R 재장전, Q/E 스킬, F 궁극기, Tab 점수판, Esc 일시정지
- 모바일: 왼쪽 가상 조이스틱(끝까지 밀면 달리기), 오른쪽 드래그로 시점, 사격 버튼을 누른 채 드래그하면 조준 이동. 메뉴의 "터치 조작 강제 표시"로 PC에서도 확인 가능

## 배포
- **GitHub Pages**: https://ywshin0527.github.io/semi-realistic/ — `.github/workflows/pages.yml` 이 푸시할 때마다 빌드해서 `gh-pages` 브랜치에 올립니다. (저장소 Settings → Pages 의 Source 가 `gh-pages` 브랜치 / root 여야 합니다)

### Render Static Site (선택)
- Build Command: `npm install && npm run build`
- Publish Directory: `dist`

## 구조
`src/main.js` 렌더러·메뉴·루프 · `game.js` 경기/전투/스킬 · `agent.js` 캐릭터 물리 · `bot.js` 봇 AI · `world.js` 맵/충돌/길찾기 · `models.js` 캐릭터·무기 모델 · `effects.js` 파티클 · `hud.js` · `input.js` 키보드/터치 · `audio.js` 합성 사운드 · `textures.js` 절차적 텍스처 · `heroes.js` 영웅 수치
