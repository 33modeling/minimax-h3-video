<!-- repo-navigation:begin -->
# minimax-h3-video 작업 지침

GPU 수와 번호는 자동으로 확인합니다. 실행할 때는 아래 두 명령 중 하나만 고릅니다.

먼저 `README.md`를 읽는다. 더 필요하면 `docs/ARCHITECTURE.md`(설계와 모듈 연결), `docs/code-atlas.md`(데이터 흐름과 바꿀 때 영향받는 곳)를 본다. 고칠 파일이 있는 폴더에 `AGENTS.md`가 따로 있으면 그 규칙을 먼저 따른다.

## 명령

저장소 맨 위 폴더에서 실행한다.

```bash
npm ci                       # 의존성 설치, `node_modules`가 없을 때만
npm run build                # node scripts/build-ui.mjs
npm run test:studio          # node tests/e2e/video_studio.mjs
npm run test:navigation      # node tests/e2e/project_navigation.mjs
npm run install:studio       # python3 scripts/install-video-tools.py
npm run test:reference       # node tests/e2e/reference_studio.mjs
npm run install:hyperframes  # node scripts/install-hyperframes.mjs
npm run test:hyperframes     # PYTHONPATH=src python3 -m unittest discover -s tests -p test_motion.py -v
```

## 고치는 곳

- `src/h3video/cli.py`: 명령 진입
- `src/h3video/config.py`: 설정·등록
- `shortform/src/main.js`: 시작 파일
- `shortform/shorts/cli.py`: 명령 진입
- `shortform/index.html`: 화면과 스타일
- `shortform/src/ai/generate.js`: 결과 파일을 만드는 스크립트
- `scripts/build-ui.mjs`: 결과 파일을 만드는 스크립트
- `scripts/serve.sh`
- `tests/`: 검사. 동작을 바꾸면 그 동작을 확인하는 검사도 함께 고친다.

## 일하는 규칙

- 질문에는 답만 한다. 고치라는 말이 있을 때 고치고, 시킨 범위만 바꾼다.
- 시작할 때 `git status --short`를 본다. 내가 바꾸지 않은 변경은 그대로 두고, 내 파일만 골라 커밋한다.
- 파일 이름, 명령, 숫자는 기억이 아니라 파일을 열어 확인하고 쓴다. 확인하지 못한 것은 확인하지 못했다고 적는다.
- 비밀번호, 토큰, 개인 자료는 커밋과 출력에 넣지 않는다. 커밋 문구와 파일에 AI 도구 이름이나 서명을 넣지 않는다.

## 끝내는 기준

1. 바꾼 뒤 `npm run build`를 실행했고 통과했다. 실패하면 출력 그대로 보고하고 원인을 고친다.
2. 화면을 바꿨으면 폭 390px과 1280px에서 글자 넘침, 가로 스크롤, 콘솔 오류가 없는지 봤다.
3. 커밋하고 push한 뒤 `git ls-remote origin HEAD`가 내 커밋과 같은지 확인했다.
4. 보고에 바뀐 점, 실행한 명령과 결과, 하지 못한 확인을 적었다.
<!-- repo-navigation:end -->
