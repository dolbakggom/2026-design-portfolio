# Liquid Glass 개발 배포

대상 브랜치는 `dev-liquid-glass`, 검수 주소는 `https://dev-liquid-glass.dolbakggom.com`이다.
운영 프로젝트의 빌드 설정과 `wrangler.toml`은 그대로 둔다. 이 브랜치에서 일반 `wrangler deploy`나 `db:migrate:remote`를 실행하면 운영 환경을 대상으로 할 수 있다. 아래 전용 명령만 사용한다.

| 구분 | 개발 전용 리소스 |
| --- | --- |
| Worker | `portfolio-dev-liquid-glass` |
| D1 | `portfolio-db-dev-liquid-glass` |
| R2 | `portfolio-media-dev-liquid-glass` |
| KV | `portfolio-session-dev-liquid-glass` |

## 배포 전 확인

- Node.js 24에서 `npm ci`, `npm run test:unit`, `npm run build:liquid-glass`, `npm run deploy:liquid-glass -- --dry-run` 순으로 검증한다. 모의 배포에서 DB와 KV의 0으로 채운 ID는 원격 접근이 없는 빌드용 값이다.
- 원격 배포 명령은 `npm run deploy:liquid-glass`다. 현재 브랜치와 빌드가 개발용인지 확인하고 활성 `dolbakggom.com` 영역에서 계정을 찾는다. Cloudflare 인증에는 전용 토큰 또는 로컬에서 승인한 Wrangler 로그인을 사용한다. 토큰과 실제 데이터는 저장소에 넣지 않는다.
- 전용 토큰은 해당 계정의 Workers Scripts, Workers KV Storage, Workers R2 Storage, D1 편집 권한과 `dolbakggom.com` 영역의 Zone 읽기, Workers Routes 편집 권한이 필요하다. 계정 단위 편집 권한은 운영 리소스에도 미칠 수 있다. 신뢰할 수 있는 개발 브랜치만 배포 자격 증명을 사용할 수 있게 제한한다.
- 기존 운영 Worker의 브랜치 프리뷰가 별도로 켜져 있다면 이 브랜치에서 일반 Workers Builds 빌드는 안전을 위해 중단된다. 전용 빌드 명령을 운영 프로젝트에 추가하지 않는다.

## 데이터와 도메인

첫 실행에서 원본 D1에는 공개 작품, 상세 블록, 프로필, 이력과 해당 미디어 메타데이터를 조회하는 SELECT 문만 보낸다. 원본 R2에서는 참조한 파일과 파생 이미지를 읽는다. 개발 버킷에 쓴 뒤 바이트를 대조하고 전용 DB에서 건수와 외래 키를 확인한다. 초기화가 완료되면 이후 배포 시 작품을 다시 복제하지 않는다. 배포 이력이 있는 DB나 소유 여부를 확인할 수 없는 같은 이름의 리소스는 초기화하지 않는다.

도메인은 기존 DNS 레코드와 다른 Worker 연결을 덮어쓰지 않도록 변경 사항을 확인한 뒤 별도로 연결한다. 충돌하면 해당 레코드를 삭제하지 말고 Cloudflare에서 소유자를 확인한다. 최초 TLS 발급이 늦어지면 인증서 상태를 확인한 후 같은 배포를 다시 실행할 수 있다.

검수 사이트는 링크를 아는 누구나 볼 수 있다. 검색 수집은 차단하고 관리자, 통계 수집, 쓰기 요청은 허용하지 않는다. 세션, 관리자 비밀값, 방문 기록, 미공개 작품은 이전하지 않는다. 배포 검증은 HTTPS, DB 상태, 전체 작품 링크와 상세 조회, 색인 차단 헤더, 관리자 및 분석 경로 차단을 확인한다.

## GitHub Actions 자동 배포

[저장소 환경 설정](https://github.com/dolbakggom/2026-design-portfolio/settings/environments)에서 `dev-liquid-glass` 환경을 선택하고 배포 브랜치를 같은 이름의 브랜치로 제한한다. 위 권한의 토큰을 환경 시크릿 `LIQUID_GLASS_CF_API_TOKEN`으로 저장한다. 계정 ID는 활성 영역을 통해 확인하므로 별도 설정이 필요 없다.

`.github/workflows/dev-liquid-glass.yml`은 이 저장소의 `dev-liquid-glass` 브랜치에 푸시할 때만 실행된다. 설치, 단위 테스트, 전용 빌드와 모의 배포를 거친 뒤에만 토큰을 전달한다. 처음 푸시할 때 시크릿이 없어 배포가 멈췄다면 시크릿을 추가하고 [Actions](https://github.com/dolbakggom/2026-design-portfolio/actions)에서 해당 실행의 실패 작업을 다시 실행한다. 배포 결과는 마지막 검증 단계에서 확인한다.

## 배포 후 확인

배포 스크립트가 커밋 앞 12자리를 Worker 버전 태그로 기록한다. Cloudflare API에서 실제 트래픽 100%를 받는 버전, 개발 전용 바인딩, 검수 도메인을 확인한 후 공개 경로 검사를 실행한다. GitHub 실행 서버가 Cloudflare 사람 확인 응답(HTTP 403 및 `cf-mitigated: challenge`)을 받으면 API 검증 결과와 경고를 남기고 공개 경로는 일반 브라우저에서 따로 확인한다. 다른 403이나 DB·도메인·버전 불일치는 배포 검증 실패로 처리한다.
