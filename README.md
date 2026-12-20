# EnglishQuizz Backend

API cho EnglishQuizz — ứng dụng học từ vựng dùng riêng trong gia đình, tham khảo bố cục và tính năng của [luyentu.com](https://luyentu.com/): flashcard, spaced repetition (FSRS), nhiều chế độ luyện tập, lộ trình học, và AI tạo từ.

- Thiết kế: [`docs/DESIGN.md`](docs/DESIGN.md)
- Frontend: [DuckmanIT/EnglishQuizz](https://github.com/DuckmanIT/EnglishQuizz)
- Stack: NestJS 12 · TypeScript (ESM) · PostgreSQL · Prisma 7 · Vitest

## Yêu cầu

- Node.js 24+
- Docker Desktop (chạy Postgres + Redis khi dev) — hoặc dùng DB trên Neon và đặt URL vào `.env`

## Chạy ở máy

```bash
npm install                 # cài package và sinh Prisma Client
cp .env.example .env        # chỉnh nếu cần
docker compose up -d        # Postgres :5432, Redis :6379
npm run db:migrate          # tạo/áp dụng migration
npm run db:seed             # nạp các lộ trình dựng sẵn
npm run start:dev           # http://localhost:4000
```

- Health check: `GET http://localhost:4000/api/v1/health`
- Swagger UI: http://localhost:4000/docs — OpenAPI JSON: http://localhost:4000/docs-json

## Môi trường

- **Localhost:** `.env` + `docker compose`, như trên.
- **Production:** chỉ deploy từ `main` sau khi CI (lint, typecheck, test, build, docker build) pass — xem [`.github/workflows/ci.yml`](.github/workflows/ci.yml) và mục "Môi trường & quy trình deploy" trong [`docs/DESIGN.md`](docs/DESIGN.md).

### Giới hạn người đăng nhập

`AUTH_ALLOWED_EMAILS` là danh sách email được đăng nhập, cách nhau bằng dấu phẩy, không phân biệt hoa thường. Ví dụ: `AUTH_ALLOWED_EMAILS=a@example.com,b@example.com`.

- **Để trống:** ai có tài khoản Google đã xác minh email đều đăng nhập được.
- **Có giá trị:** email khác bị từ chối với mã `AUTH_EMAIL_NOT_ALLOWED` (403). Phiên cũ của email đó không làm mới được nữa; access token đã cấp còn dùng được tới khi hết hạn, tối đa 15 phút theo mặc định.
- **Giá trị sai** (ví dụ chỉ có dấu phẩy, hoặc dùng dấu `;`): server không khởi động, để không vô tình mở cửa cho mọi người.
- Chỉ điền email thật vào `.env` ở máy hoặc biến môi trường trên nền tảng hosting, không commit.

### Nạp lộ trình học

`npm run db:seed` đọc mọi file trong `prisma/seed/paths/` và ghi vào database ở `DIRECT_URL` (không có thì `DATABASE_URL`). Chạy lại bao nhiêu lần cũng được: không tạo trùng, không mất tiến độ học. Cách thêm lộ trình mới nằm ở mục "Catalog / Lộ trình" trong [`docs/DESIGN.md`](docs/DESIGN.md).

Deploy không tự chạy seed. Để nạp vào production, sau khi migration đã lên, chạy ở máy bằng PowerShell rồi dán connection string trực tiếp (không pooled) khi được hỏi:

```powershell
$env:DIRECT_URL = Read-Host "DIRECT_URL production"
npm run db:seed -- --allow-remote
Remove-Item Env:DIRECT_URL
```

### AI tạo từ

Mặc định dùng Claude Haiku 5.5. Cần một API key của Claude Console trong `AI_API_KEY`, đặt ở `.env` hoặc biến môi trường trên nền tảng hosting, không commit. Chưa có key thì các route AI trả 503 `AI_NOT_CONFIGURED`, phần còn lại vẫn chạy.

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `AI_PROVIDER` | `anthropic` | `fake` trả từ mẫu để thử ở máy, không tốn tiền; bị bỏ qua ở production |
| `AI_API_KEY` | trống | API key |
| `AI_MODEL` | `claude-haiku-5-5` | Đổi model |
| `AI_DAILY_LIMIT` | `20` | Số lượt thành công mỗi người mỗi ngày |
| `AI_TIMEOUT_SECONDS` | `90` | Thời gian chờ tối đa, 5 tới 280 |
| `AI_MAX_OUTPUT_TOKENS` | `16000` | Trần token trả về mỗi lượt, 1000 tới 20000 |

Xu:

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `DAILY_COIN_CAP` | `2000` | Số xu tối đa mỗi người nhận từ các lượt học trong một ngày (theo múi giờ người dùng) |

## Scripts

| Lệnh | Mô tả |
|---|---|
| `npm run start:dev` | Chạy dev, tự reload |
| `npm run build` / `npm run start:prod` | Build và chạy bản production |
| `npm run lint` / `npm run typecheck` | oxlint / tsc |
| `npm test` | Unit test (`src/**/*.spec.ts`) |
| `npm run test:e2e` | E2E test (`test/**/*.e2e-spec.ts`) trên DB riêng `englishquizz_test` — cần `docker compose up -d` |
| `npm run db:migrate` | `prisma migrate dev` (dùng `DIRECT_URL`) |
| `npm run db:deploy` | Áp dụng migration ở production |
| `npm run db:studio` | Prisma Studio |
| `npm run db:seed` | Nạp hoặc cập nhật các lộ trình dựng sẵn |
