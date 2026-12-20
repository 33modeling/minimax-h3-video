> **작업 순서** · 이 문서와 [프로젝트 안내](./README.md)를 먼저 읽는다. 수정할 파일까지 경로를 따라 하위 지침을 확인하고, 기존 변경 사항과 이번 작업의 검증 범위를 구분한다.

<!-- repo-navigation:begin -->
# 에이전트 작업 가이드 · minimax-h3-video

GPU 수와 번호는 자동으로 확인합니다. 실행할 때는 아래 두 명령 중 하나만 고릅니다.

- 작업 전 읽을 문서 · `README.md`, `docs/ARCHITECTURE.md`, `docs/BUG-LEDGER.md`, `docs/HYPERFRAMES_INTEGRATION.md`.

## 변경 지점 찾기

- 환경·빌드 설정 · `package.json`, `pyproject.toml`, `shortform/Makefile`, `shortform/package.json`, `shortform/pyproject.toml`. 버전과 작업 디렉터리를 확인하고 기존 잠금 파일을 유지한다.
- 명령 진입 — `src/h3video/cli.py` · `validate_job`, `run_jobs`, `quickstart`, `preview_or_run` · `fetch`, `subprocess`, `argparse`
- 설정·등록 — `src/h3video/config.py` · `load`, `save`, `check_value`, `path` · `json.dump`, `write_text`, `read_text`
- 진입 후보 — `shortform/src/main.js` · `saveCurrent`, `parseJsonText`, `syncFiles`, `restoreSaved` · `localStorage`, `sessionStorage`, `requestAnimationFrame`
- 명령 진입 — `shortform/shorts/cli.py` · `save_state`, `load_spec`, `parse_gen_size`, `KoArgParser` · `argparse`, `json.dump`, `write_text`
- 화면 구성 — `shortform/index.html` · `startArea`, `start-h`, `startExample`, `startStory`
- 산출물 생성 — `shortform/src/ai/generate.js` · `checkConnection`, `GenError`, `trimSlash`, `call`
- `scripts/serve.sh` · `port_busy`
- 산출물 생성 — `scripts/build-ui.mjs`

## 함께 추적할 참조

- `src/h3video/cli.py`에서 참조하는 경로 · `src/h3video/client.py`, `src/h3video/media_input.py`, `src/h3video/jobs.py`, `src/h3video/progress.py`.
- `src/h3video/config.py`에서 참조하는 경로 · `src/h3video/client.py`.
- `shortform/src/main.js`에서 참조하는 경로 · `shortform/src/app/caption-style.js`, `shortform/src/render/still-export.js`, `shortform/src/render/cover-export.js`, `shortform/src/style.css`.
- `shortform/shorts/cli.py`에서 참조하는 경로 · `shortform/shorts/progress.py`.
- 이름이나 형식을 바꾸기 전에 참조 측의 기본값과 경로 해석을 확인한다. 직접 적힌 참조만으로 동적 로딩이나 모든 호출 관계가 드러나지는 않는다.
- 작성 당시 변경 이력에서 함께 살펴볼 파일 · `USAGE.md`, `VIDEO.md`, `examples/jobs_example.md`. 작업 시점에는 `git log -5 --oneline -- .`에서 범위를 다시 확인한다.

## 작업 순서와 회귀 기준

- `src/h3video/cli.py`의 `execute_jobs` 본문에서 `validate_job`, `preflight`, `interrupted`, `scene_line` 호출을 확인한다. 반환 형식이나 예외 처리를 바꾸면 이 호출부의 분기도 검토한다.
- `src/h3video/config.py`의 `save` 본문에서 `path` 호출을 확인한다. 반환 형식이나 예외 처리를 바꾸면 이 호출부의 분기도 검토한다.
- `shortform/src/main.js` · `make` 정의 부근의 `stopPlay`, `setBusy`, `saveCurrent`, `setProgress` 호출을 대조한다. 입력 가공과 결과 반영 중 어느 단계에서 값이 달라지는지 나눠 본다.
- `shortform/src/main.js` · `error`, `click`, `visibilitychange`, `change`, `input`, `dragenter` 이벤트 등록 지점을 찾는다. 동일 동작에서 핸들러가 두 번 불리거나 화면 전환 후 남는지 확인한다.
- 먼저 작은 예시 입력과 기대 결과를 정한다. 정상 입력과 누락된 설정을 각각 검증하고 실패한 단계에서 이미 바뀐 파일이나 상태를 확인한다. 같은 입력을 다시 처리했을 때 중복되는 변경을 찾는다.
- 기존 실행 환경에 설치·동기화하지 말고 격리된 경로에서 차이를 검토한다. 저장소에서 정한 형식 검사와 변경 모듈의 회귀 검사를 구분한다.
- `shortform/src/main.js` · 빈 저장소와 이전 버전 데이터로 각각 시작한다. 읽기 실패가 정상 데이터 덮어쓰기로 이어지지 않는지 확인한다.
- `shortform/src/main.js` · 중지와 재진입에서 예약된 콜백이 누적되지 않는지 확인한다. 탭 복귀 직후의 시간 차도 검사한다.
- `shortform/src/main.js` · 권한 거절 또는 오디오 초기화 실패 후 재시도와 종료 시 리소스 해제를 확인한다.

## 검증과 인계

- `tests/test_dserver.py` 검토할 사례 · `test_addr`, `test_to_cpu`.
- `tests/test_cli_inputs.py` 검토할 사례 · `test_empty_files_are_rejected`.
- `tests/storyboard.test.mjs` 검토할 사례 · `storyboard sheet escapes text and marks scenes without previews`.
- 기존 의존성 환경에서 `package.json`의 실행 내용을 확인한다. 변경 범위에 맞춰 `npm run build` 순으로 선택한다.
- 검사 후보 · `tests/mock_server.py` — `start`, `make_handler`.
- 검사 후보 · `tests/test_dserver.py` — `setUp`, `MemoryCheckTest`.
- 검사 후보 · `tests/inmemory_http.py` — `Response`, `send_error`.
- 검사 후보 · `tests/test_cli_inputs.py` — `run_cli`, `setUp`.
- 좁은 범위로 재현할 때는 테스트의 사전 조건과 외부 의존성을 먼저 읽고 `node --test tests/storyboard.test.mjs` 중 해당하는 명령을 선택한다.
- 작업 전후 `git status --short`로 기존 변경을 구분한다. `git diff --cached --check`와 `git diff --cached --stat`으로 커밋 범위를 확인한다. 실행한 검사와 미실행 사유를 구분하고 인증값과 개인 자료는 제외한다.
<!-- repo-navigation:end -->
