# Linux(미니 PC) 배포

AI Office를 집 미니 PC 같은 Linux 서버에서 돌리고 다른 기기의 브라우저로 접속하는 방법이다. 보안 설계는 `ARCHITECTURE.md` 19절.

## 1. 준비

- Node.js 22.13 이상, 권장 24(`node:sqlite` 사용), pnpm, git, Claude Code CLI(`claude`가 PATH에 있고 로그인돼 있어야 한다).
- node-pty 네이티브 빌드 도구: Debian/Ubuntu `sudo apt install -y build-essential python3`.
- 포트·프로세스 표시(P9)에 `ss`(iproute2)를 쓴다. 대부분 기본 설치돼 있다.

## 2. 설치와 빌드

```bash
git clone <저장소> ~/ai-office && cd ~/ai-office
pnpm install
pnpm build          # shared → server → web(dist)
```

서버는 `packages/web/dist`가 있으면 같은 포트(기본 4000)로 웹 화면도 제공한다. 운영에서는 Vite 개발 서버(5173)를 외부에 열지 않는다. Vite 프록시를 거친 요청은 서버가 로컬 요청으로 보기 때문이다.

데이터 폴더는 `~/.ai-office`(`AI_OFFICE_DATA_DIR`로 변경 가능)이고 `config.yaml`, `db.sqlite`, `backups/` 등이 들어간다.

## 3. 관리자 계정과 원격 허용

1. 미니 PC에서 먼저 로컬로 실행한다: `pnpm start`
2. 미니 PC 브라우저(또는 SSH 터널 `ssh -L 4000:127.0.0.1:4000 mini`)로 `http://127.0.0.1:4000` 접속.
3. 설정 > 보안·원격 접속에서 관리자 계정을 만들고, 허용 IP(예: `192.168.0.0/24`, Tailscale `100.64.0.0/10`)를 넣는다.
4. 실행 모드를 "원격 허용"으로 바꾸고 서버를 다시 시작한다(`config.yaml`의 `server.host`가 `0.0.0.0`으로 저장된다).

환경 변수 `AI_OFFICE_HOST`, `AI_OFFICE_PORT`로 `config.yaml` 값을 덮어쓸 수 있다.

## 4. HTTPS

앱은 TLS를 직접 하지 않는다. 다음 중 하나를 권한다.

- **Tailscale**(권장): 기기끼리 암호화된 사설망. 실행 모드는 원격 허용, 허용 IP는 `100.64.0.0/10`.
- **Tailscale serve / Caddy / nginx**: 같은 PC의 프록시가 HTTPS를 받아 `127.0.0.1:4000`으로 넘긴다. 이때 실행 모드는 로컬 전용으로 두고 "프록시 뒤에서 실행"을 켠다. 켜면 `X-Forwarded-For`로 실제 IP를 보고, 프록시를 거친 요청은 로컬로 보지 않아 로그인이 필요하다.

Caddy 예:

```
office.example.com {
  reverse_proxy 127.0.0.1:4000
}
```

공유기 포트포워딩으로 http를 그대로 인터넷에 여는 것은 권하지 않는다. 앱 안의 터미널은 그 PC의 셸과 같다.

## 5. systemd로 상시 실행

`~/.config/systemd/user/ai-office.service`:

```ini
[Unit]
Description=AI Office
After=network-online.target

[Service]
WorkingDirectory=%h/ai-office
ExecStart=/usr/bin/env pnpm start
Restart=on-failure
Environment=NODE_ENV=production

[Install]
WantedBy=default.target
```

```bash
systemctl --user daemon-reload
systemctl --user enable --now ai-office
loginctl enable-linger $USER   # 로그아웃해도 계속 실행
journalctl --user -u ai-office -f
```

## 6. 비밀번호 분실

서버 PC에서 `pnpm admin:reset` → 관리자 계정과 모든 로그인 세션이 지워지고 "로컬도 로그인 요구"가 꺼진다. 그 PC에서 다시 접속해 새 계정을 만든다.

## 7. DB

인스턴스마다 로컬 SQLite를 쓴다. 원격 DB는 두지 않는다(ARCHITECTURE 19절). 백업은 서버를 멈춘 뒤 데이터 폴더를 복사하면 된다.
