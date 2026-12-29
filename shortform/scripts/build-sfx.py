#!/usr/bin/env python3
"""효과음 묶음 만들기: 두 공개 묶음에서 고른 소리를 작은 mp3 로 바꾸고 목록(catalog.json)을 쓴다.

사용: python3 shortform/scripts/build-sfx.py <sfx-kit 폴더> <uisfx 패키지 폴더>
원본: https://github.com/wyzowl/sfx-kit 92780e7ab0cdfb557497a988089c47f46e8c7412 (CC0 1.0)
      npm uisfx 0.4.0 의 sounds/ (CC0 1.0)
"""
import json
import shutil
import subprocess
import sys
from pathlib import Path

OUT = Path(__file__).resolve().parents[2] / "src/h3video/studio/sfx"
# 묶음 이름 → 'id 한국어 이름' (arcade/ 로 시작하면 uisfx)
PICK = {
    "장면 전환": """whoosh-fast-soft 휙, 가볍게|whoosh-fast-hard 휙, 세게|whoosh-medium-medium 휘익|whoosh-slow-soft 휘이익, 느리게|swish-medium 쉭|swipe-medium-soft 화면 쓸어 넘기기|zip-in-medium 쏙 들어오기|zip-out-medium 쏙 나가기|reverse-whoosh-short-strong 빨려 들기, 짧게|reverse-whoosh-medium-soft 빨려 들기, 부드럽게|move-zoom-in 확대|move-zoom-out 축소|move-spin 빙글 돌기|move-bounce 통통 튀기""",
    "긴장과 강조": """riser-1s-strong 점점 고조, 1초|riser-2s-strong 점점 고조, 2초|riser-4s-soft 점점 고조, 4초|faller-1s-soft 떨어지는 소리|impact-medium-firm 탁|impact-heavy-hard 쿵, 짧게|impact-deep-firm 쿵, 깊게|boom-hit-strong 붐|boom-drop-medium 붐, 길게|bass-sub-drop-short 낮게 가라앉기|cinematic-drum-big 영화 북소리|cinematic-slam-big 영화 충격음|cinematic-metal-big 금속 충격음""",
    "글자와 그림 등장": """pop-small-in 뽁, 작게|pop-medium-bubble 물방울 뽁|pop-large-in 뽁, 크게|appear-poof 펑 나타나기|appear-burst 터지며 나타나기|transform-grow 커지기|shimmer-short-sparkle 반짝|shimmer-medium-bright 반짝반짝|shimmer-long-soft 은은한 반짝임|tone-ding-high 딩|data-number-land 숫자 멈춤|data-countup-short 숫자 올라가기, 짧게|data-countup-long 숫자 올라가기, 길게|data-progress-short 막대 차오르기""",
    "타자와 필기": """keyboard-letter-medium 자판 한 번|keyboard-typing-quick-short 자판 치기, 짧게|keyboard-typing-quick-medium 자판 치기|keyboard-typing-steady-long 자판 치기, 길게|writing-pen-write 펜으로 쓰기|writing-pencil-draw 연필로 그리기|writing-marker-draw 마커로 긋기|writing-highlighter 형광펜 긋기|writing-chalk-write 분필로 쓰기|props-page-turn 책장 넘기기""",
    "버튼과 알림": """click-mouse-medium 마우스 클릭|click-tap-medium 화면 누르기|click-toggle-on-medium 스위치 켜기|mechanical-shutter-light 카메라 셔터|notification-message-in-clear 메시지 도착|notification-message-out-soft 메시지 보내기|notification-attention-clear 알림|notification-success-ding-ding 정답 딩동|notification-success-chime 완료|notification-error-soft 오류|notification-failure-wobble 실패, 우스꽝스럽게|digital-denied 거부|phone-ring-modern 전화벨|phone-vibrate-table 휴대폰 진동""",
    "생활 소리": """props-doorbell 초인종|props-shop-bell 가게 문 종|props-splash 물 튀기기|props-scissors 가위질|props-box-open 상자 열기|foley-glass-touch 유리잔 부딪히기|money-coin-drop 동전 떨어지기|money-register 금전 등록기|time-clock 시계 초침|time-countdown 카운트다운|time-alarm 자명종""",
    "축하와 마무리": """celebration-applause-small 박수|celebration-applause-big 큰 박수|celebration-popper 폭죽 한 발|celebration-fireworks 불꽃놀이|notification-success-fanfare 짧은 팡파르|sting-bright-short 밝은 마무리|sting-playful-short 장난스러운 마무리|sting-warm-short 따뜻한 마무리""",
    "디지털과 게임": """digital-glitch-clear 화면 깨짐|digital-static 지지직|digital-power-up 전원 켜기|digital-power-down 전원 끄기|digital-scan-subtle 훑어보기|arcade/start 게임 시작|arcade/reward 게임 동전|arcade/bonus 게임 보너스|arcade/level-up 게임 레벨 업|arcade/achievement 게임 업적|arcade/error 게임 실수""",
}


def main(kit: Path, ui: Path) -> None:
    known = {s["id"]: s for s in json.loads((kit / "sounds.json").read_text(encoding="utf-8"))["sounds"]}
    shutil.rmtree(OUT, ignore_errors=True)
    OUT.mkdir(parents=True)
    rows = []
    for group, text in PICK.items():
        for item in text.split("|"):
            key, name = item.strip().split(" ", 1)
            if key.startswith("arcade/"):
                src, at, source, key = ui / "sounds" / f"{key}.mp3", 0, "uisfx", "game-" + key.split("/")[1]
            else:
                s = known[key]
                src, at, source = kit / s["file"], (s.get("sync") or {}).get("at") or 0, "sfx-kit"
            out = OUT / f"{key}.mp3"
            subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-i", str(src), "-map_metadata", "-1", "-ar", "48000",
                            "-c:a", "libmp3lame", "-b:a", "96k", str(out)], check=True)
            seconds = float(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(src)],
                                           capture_output=True, text=True, check=True).stdout)
            rows.append({"id": key, "name": name, "group": group, "sync": round(at, 3), "duration": round(seconds, 3), "source": source})
    lines = ",\n".join("  " + json.dumps(r, ensure_ascii=False) for r in rows)
    (OUT / "catalog.json").write_text(f'{{"version": 1, "sounds": [\n{lines}\n]}}\n', encoding="utf-8")
    (OUT / "LICENSE.txt").write_text(
        "효과음은 모두 CC0 1.0(퍼블릭 도메인)입니다. 출처 표시 없이 상업 영상에도 쓸 수 있습니다.\n"
        "https://creativecommons.org/publicdomain/zero/1.0/legalcode\n\n"
        "- game- 으로 시작하지 않는 소리: sfx-kit (Wyzowl), https://github.com/wyzowl/sfx-kit 92780e7\n"
        "- game- 으로 시작하는 소리: uisfx 0.4.0 의 arcade 묶음, https://www.npmjs.com/package/uisfx\n", encoding="utf-8")
    print(len(rows), "개")


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]))
