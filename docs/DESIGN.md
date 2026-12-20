# EnglishQuizz Backend — Thiết kế

> Backend cho ứng dụng học từ vựng dùng riêng trong gia đình (3 người), tham khảo [luyentu.com](https://luyentu.com/): flashcard, lặp lại ngắt quãng (spaced repetition), nhiều chế độ luyện tập, coin, lộ trình học và AI tạo từ.
>
> Chỉ làm giống về bố cục, luồng và tính năng. Không dùng logo, hình ảnh, mã nguồn hay bộ từ của luyentu.com, và không gọi API của họ.

- **Stack:** NestJS + TypeScript, PostgreSQL + Prisma
- **AI provider:** Claude Haiku 5.5 (`claude-haiku-5-5`) qua lớp `AiProvider`, đổi model bằng biến môi trường
- **Frontend:** repo riêng [DuckmanIT/EnglishQuizz](https://github.com/DuckmanIT/EnglishQuizz) — Next.js (App Router) + TypeScript, chạy ở `http://localhost:3000` khi dev, gọi backend qua `NEXT_PUBLIC_API_BASE_URL`
- **Trạng thái:** đã chạy production với auth, bộ từ và thẻ, SRS, 5 chế độ học và thống kê. Coin và chế độ Hỗn hợp có từ đợt 1b. Phần còn lại theo bảng đợt ở mục 1.

### Hợp đồng với frontend

- Backend xuất OpenAPI spec (Swagger) tại `/docs-json`; frontend sinh type cho `lib/api/` từ spec này (vd `openapi-typescript`) để type hai bên luôn khớp.
- CORS cho phép origin của frontend (lấy từ env `CORS_ORIGINS`, mặc định `http://localhost:3000`).
- Auth: access token gửi qua header `Authorization: Bearer`; refresh token đặt trong cookie `httpOnly; Secure; SameSite=Lax` để Next.js (kể cả Server Components) dùng được.
- Backend giữ quyền chấm điểm và tính lịch ôn; frontend chỉ giữ state của phiên học đang chạy.

---

## 1. Phạm vi tính năng

### Bản tham chiếu (luyentu.com)

| Nhóm | Tính năng |
|---|---|
| Trang chính | Tổng từ, đã thuộc, tiến độ %, đến hạn; chuỗi ngày học 7 ngày gần nhất; truy cập nhanh; lộ trình |
| Bộ từ | Tạo, sửa, sao chép, nhập hàng loạt, thư mục, chia sẻ link; tab Cộng đồng có Thịnh hành, Mới nhất và upvote |
| Luyện tập | Lật thẻ, trắc nghiệm, nối từ, gõ từ, nghe viết, và chế độ tổng hợp; mỗi lượt được coin; lịch sử luyện tập |
| Ôn tập | Spaced repetition (SRS) với nút Bắt đầu ôn tập |
| AI | Tạo từ theo chủ đề hoặc đoạn văn |
| Lộ trình | Lộ trình dựng sẵn theo nhóm (THPT, IELTS, TOEIC…), có % tiến độ |
| Coin | Cửa hàng ảnh đại diện và hình nền; bảng xếp hạng |
| Lớp học | Mã vào lớp, giao bài, tiến độ |

### Thứ tự làm (chốt 2026-12-15, thay cho cách chia Pha 1/2/3 cũ)

| Đợt | Nội dung backend |
|---|---|
| 0 | Danh sách email được đăng nhập (`AUTH_ALLOWED_EMAILS`) |
| 1a | `totalCards` trong `/stats/overview` |
| 1b | Phiên học lưu DB, coin, chế độ `MIXED`, lịch sử luyện tập |
| 2 | Lộ trình và script seed (nội dung tự soạn); danh sách từ qua mọi bộ và ghi chú của thẻ; AI tạo từ (có giới hạn lượt mỗi ngày) |
| 3 | A: thư mục, chia sẻ, cộng đồng, xuất CSV. B: cài đặt luyện tập, gợi ý, thống kê, 6 cấp ghi nhớ. C: cửa hàng, xếp hạng. D: ba game, dịch câu, phát âm. E: lớp học. F: thêm nội dung lộ trình |

**Không làm:** thanh toán và gói Premium, đăng nhập Apple hay email. Những mục dưới đây còn nhắc tới chúng (hội thoại AI, subscription, `PlanGuard`) là thiết kế cũ, giữ lại để tham khảo.

---

## 2. Kiến trúc tổng quan

```
Client (Web / Mobile)
        │  REST + JSON (JWT Bearer)       WebSocket/SSE (stream hội thoại AI)
        ▼
┌─────────────────────── NestJS API ───────────────────────┐
│ auth · users · decks · cards · catalog(paths) · study    │
│ srs · dictation · ai · conversation · subscription       │
│ media · stats · admin                                    │
└──────┬──────────────┬──────────────┬─────────────┬───────┘
       ▼              ▼              ▼             ▼
  PostgreSQL       Redis          Object storage   AI provider
  (Prisma)     (cache, rate     (S3: ảnh upload,    (qua AiProvider
               limit, BullMQ)    audio TTS)         abstraction)
```

- **Monolith module hoá** — tách module theo domain, đủ cho giai đoạn đầu; tách service sau nếu cần.
- **Hàng đợi (BullMQ trên Redis)** cho tác vụ chậm: sinh flashcard bằng AI, OCR ảnh, tạo audio TTS, gửi nhắc ôn.
- **Cấu trúc thư mục dự kiến:**

```
src/
  main.ts, app.module.ts
  common/        # guards, decorators, filters, interceptors, pagination
  config/        # env schema (zod/joi), config module
  prisma/        # PrismaService
  modules/
    auth/ users/ decks/ cards/ catalog/ study/ srs/
    ai/ conversation/ subscription/ media/ stats/ admin/
prisma/
  schema.prisma, migrations/, seed.ts
test/
```

---

## 3. Mô hình dữ liệu (Prisma, rút gọn)

```prisma
enum Plan        { FREE PREMIUM }
enum AuthProvider{ GOOGLE APPLE EMAIL }
enum DeckSource  { USER SYSTEM AI }
enum Visibility  { PRIVATE UNLISTED PUBLIC }
enum StudyMode   { FLIP MULTIPLE_CHOICE DICTATION MATCH TYPE_ANSWER RHYTHM_TYPE QUICK_CHOICE WORD_BUILD TRANSLATE PRONUNCIATION }
enum SessionMode { FLIP MULTIPLE_CHOICE DICTATION MATCH TYPE_ANSWER MIXED RHYTHM_TYPE QUICK_CHOICE WORD_BUILD TRANSLATE PRONUNCIATION }
enum CoinReason  { STUDY_SESSION SHOP_PURCHASE }
enum CardState   { NEW LEARNING REVIEW RELEARNING }
enum Rating      { AGAIN HARD GOOD EASY }

model User {
  id            String   @id @default(uuid())
  email         String   @unique
  displayName   String?
  avatarUrl     String?
  nativeLang    String   @default("vi")     // ISO 639-1
  targetLangs   String[]                    // ngôn ngữ đang học
  role          String   @default("user")   // user | admin
  timezone      String   @default("Asia/Ho_Chi_Minh")
  dailyNewLimit Int      @default(20)
  coinBalance   Int      @default(0)        // luôn bằng tổng CoinTransaction, database chặn số âm
  avatarId      String?                     // vật phẩm đang dùng, id trong src/shop/catalogue.ts
  backgroundId  String?
  createdAt     DateTime @default(now())
  identities    Identity[]
  subscription  Subscription?
  decks         Deck[]
  cardProgress  CardProgress[]
  reviewLogs    ReviewLog[]
}

model Identity {               // liên kết tài khoản OAuth
  id         String       @id @default(uuid())
  userId     String
  provider   AuthProvider
  providerId String                         // sub từ Google/Apple
  user       User @relation(fields: [userId], references: [id], onDelete: Cascade)
  @@unique([provider, providerId])
}

model RefreshToken {
  id        String   @id @default(uuid())
  userId    String
  tokenHash String   @unique
  expiresAt DateTime
  revokedAt DateTime?
}

model Deck {
  id          String     @id @default(uuid())
  ownerId     String?                       // null nếu là deck hệ thống
  title       String
  description String?
  frontLang   String                        // ngôn ngữ mặt trước (vd "en")
  backLang    String                        // ngôn ngữ mặt sau (vd "vi")
  source      DeckSource @default(USER)
  visibility  Visibility @default(PRIVATE)
  coverUrl    String?
  cardCount   Int        @default(0)
  folderId    String?                       // luôn là thư mục của chính chủ deck
  publishedAt DateTime?                     // lần gần nhất chuyển sang PUBLIC
  createdAt   DateTime   @default(now())
  updatedAt   DateTime   @updatedAt
  owner       User?      @relation(fields: [ownerId], references: [id])
  folder      Folder?    @relation(fields: [folderId], references: [id], onDelete: SetNull)
  votes       DeckVote[]
  cards       Card[]
  pathItems   PathItem[]
  @@index([ownerId])
  @@index([folderId])
}

model Folder {                 // nhóm deck của một người, quyền độc lập với quyền từng deck
  id          String     @id @default(uuid())
  ownerId     String
  title       String
  description String?
  visibility  Visibility @default(PRIVATE)
  createdAt   DateTime   @default(now())
  updatedAt   DateTime   @updatedAt
  owner       User       @relation(fields: [ownerId], references: [id], onDelete: Cascade)
  decks       Deck[]
}

model DeckVote {               // mỗi người một phiếu cho mỗi deck công khai
  deckId    String
  userId    String
  createdAt DateTime @default(now())
  deck      Deck     @relation(fields: [deckId], references: [id], onDelete: Cascade)
  user      User     @relation(fields: [userId], references: [id], onDelete: Cascade)
  @@id([deckId, userId])
}

model Card {
  id          String  @id @default(uuid())
  deckId      String
  term        String                       // từ / cụm từ
  definition  String                       // nghĩa
  phonetic    String?                      // IPA / pinyin / romaji
  partOfSpeech String?
  context     String?                      // ngữ cảnh: câu tiếng Việt chèn nguyên từ tiếng Anh, hiện ở mặt trước, tối đa 500 ký tự
  example     String?
  exampleTrans String?
  note         String?                      // ghi chú tự do, tối đa 500 ký tự
  imageUrl    String?
  audioUrl    String?
  position    Int
  deck        Deck @relation(fields: [deckId], references: [id], onDelete: Cascade)
  progress    CardProgress[]
  @@index([deckId, position])
}

model CardProgress {           // trạng thái SRS của 1 user với 1 thẻ
  userId     String
  cardId     String
  state      CardState @default(NEW)
  due        DateTime  @default(now())
  stability  Float     @default(0)          // FSRS
  difficulty Float     @default(0)          // FSRS
  reps       Int       @default(0)
  lapses     Int       @default(0)
  lastReview DateTime?
  user       User @relation(fields: [userId], references: [id], onDelete: Cascade)
  card       Card @relation(fields: [cardId], references: [id], onDelete: Cascade)
  @@id([userId, cardId])
  @@index([userId, due])
}

model ReviewLog {              // lịch sử mỗi lần trả lời — phục vụ thống kê & tối ưu FSRS
  id         String    @id @default(uuid())
  userId     String
  cardId     String
  mode       StudyMode
  rating     Rating
  correct    Boolean
  answer     String?                        // câu user gõ (dictation/type)
  durationMs Int?
  reviewedAt DateTime  @default(now())
  sessionId  String?                        // null nếu trả lời ngoài phiên
  user       User @relation(fields: [userId], references: [id], onDelete: Cascade)
  session    StudySession? @relation(fields: [sessionId], references: [id], onDelete: SetNull)
  @@index([userId, reviewedAt])
  @@index([sessionId])
}

model UserSettings {           // cài đặt luyện tập; chưa có dòng = mọi giá trị mặc định
  userId             String  @id
  soundEnabled       Boolean @default(true)
  soundVolume        Int     @default(70)
  secondsPerQuestion Int?                   // null = không giới hạn giờ
  autoAdvance        Boolean @default(false)
  autoAdvanceDelayMs Int     @default(1500)
  user               User    @relation(fields: [userId], references: [id], onDelete: Cascade)
}

model StudyHint {              // số gợi ý đã dùng cho một câu của phiên
  sessionId String
  cardId    String
  count     Int
  @@id([sessionId, cardId])
}

model StudySession {           // một lượt luyện tập
  id           String      @id @default(uuid())
  userId       String
  deckId       String?                      // null nếu học nhiều deck, hoặc deck đã bị xoá
  pathId       String?                      // có giá trị nếu học cả lộ trình
  mode         SessionMode
  isPractice   Boolean     @default(false)  // luyện tự do: từ chưa tới hạn giữ nguyên lịch
  cardIds      String[]
  coinsEarned  Int?                         // 3 số này và completedAt ghi một lần lúc hoàn thành
  totalCount   Int?
  correctCount Int?
  coinsCapped  Boolean     @default(false)  // coin bị giảm vì chạm mức luyện tự do trong ngày
  score        Int?                         // chỉ ba game có điểm; điểm từng câu ở ReviewLog.points
  createdAt    DateTime    @default(now())
  completedAt  DateTime?
  user         User  @relation(fields: [userId], references: [id], onDelete: Cascade)
  deck         Deck? @relation(fields: [deckId], references: [id], onDelete: SetNull)
  path         LearningPath? @relation(fields: [pathId], references: [id], onDelete: SetNull)
  @@index([userId, createdAt])
}

model CoinTransaction {        // sổ coin: dương = kiếm, âm = tiêu
  id        String     @id @default(uuid())
  userId    String
  amount    Int
  reason    CoinReason
  sessionId String?    @unique              // mỗi phiên chỉ được thưởng một lần
  purchaseId String?   @unique              // mỗi lượt mua chỉ bị trừ một lần
  createdAt DateTime   @default(now())
  user      User          @relation(fields: [userId], references: [id], onDelete: Cascade)
  session   StudySession? @relation(fields: [sessionId], references: [id], onDelete: SetNull)
  @@index([userId, createdAt])
}

model ShopPurchase {           // một lượt mua; đồ miễn phí không có dòng nào
  id        String   @id @default(uuid())
  userId    String
  itemId    String                          // id trong src/shop/catalogue.ts
  number    Int      @default(1)            // luôn là 1, trừ tấm chắn mua lại: 2, 3…
  price     Int
  createdAt DateTime @default(now())        // tấm chắn có hiệu lực từ ngày này
  user      User     @relation(fields: [userId], references: [id], onDelete: Cascade)
  @@unique([userId, itemId, number])
}

model LearningPath {           // lộ trình dựng sẵn hoặc do AI tạo
  id          String  @id @default(uuid())
  slug        String  @unique                // "ielts-reading-vocab"
  title       String
  language    String
  description String?
  level       String?                        // "B2", "N3", "HSK4"…
  groupId     String  @default("level")      // id trong src/paths/path-groups.ts
  difficulty  Int     @default(1)            // 1 (dễ) – 5 (khó)
  position    Int     @default(0)            // thứ tự trong nhóm
  isSystem    Boolean @default(true)
  ownerId     String?                        // khác null nếu là lộ trình AI cá nhân
  items       PathItem[]
}

model PathItem {
  pathId   String
  deckId   String
  position Int
  path     LearningPath @relation(fields: [pathId], references: [id], onDelete: Cascade)
  deck     Deck         @relation(fields: [deckId], references: [id])
  @@id([pathId, deckId])
}

model UserPathEnrollment {     // có dòng này = user đã ghim lộ trình
  userId    String
  pathId    String
  startedAt DateTime @default(now())
  @@id([userId, pathId])
}

model Classroom {              // lớp học
  id          String   @id @default(uuid())
  ownerId     String
  name        String
  description String?
  joinCode    String   @unique              // 8 ký tự, chỉ chủ lớp thấy
  createdAt   DateTime @default(now())
  owner       User     @relation(fields: [ownerId], references: [id], onDelete: Cascade)
  members     ClassMember[]
  assignments ClassAssignment[]
}

model ClassMember {            // chủ lớp cũng có một dòng
  classId  String
  userId   String
  joinedAt DateTime @default(now())
  @@id([classId, userId])
}

model ClassAssignment {        // đúng một trong hai: deckId hoặc pathId (có CHECK trong DB)
  id        String    @id @default(uuid())
  classId   String
  deckId    String?
  pathId    String?
  note      String?
  dueAt     DateTime?
  createdAt DateTime  @default(now())
  @@unique([classId, deckId])
  @@unique([classId, pathId])
}

model Subscription {
  id               String    @id @default(uuid())
  userId           String    @unique
  plan             Plan      @default(FREE)
  period           String?                  // monthly | yearly
  status           String                   // active | canceled | expired
  provider         String?                  // vnpay | momo | apple | google | stripe
  providerRef      String?
  currentPeriodEnd DateTime?
  user             User @relation(fields: [userId], references: [id])
}

model AiJob {                  // job sinh flashcard bằng AI
  id        String   @id @default(uuid())
  userId    String
  type      String                          // image_to_cards | text_to_cards | path
  status    String                          // queued | running | done | failed
  input     Json
  result    Json?
  error     String?
  deckId    String?                         // deck được tạo ra
  createdAt DateTime @default(now())
}

model Conversation {
  id        String   @id @default(uuid())
  userId    String
  scenario  String                          // travel | work | interview | custom
  language  String
  level     String?
  createdAt DateTime @default(now())
  messages  ConversationMessage[]
}

model ConversationMessage {
  id             String   @id @default(uuid())
  conversationId String
  role           String                     // user | assistant
  content        String
  corrections    Json?                      // gợi ý sửa lỗi ngữ pháp/từ vựng
  createdAt      DateTime @default(now())
  conversation   Conversation @relation(fields: [conversationId], references: [id], onDelete: Cascade)
}

model UsageCounter {           // đếm quota AI theo ngày/tháng
  userId String
  key    String                             // "ai_cards:2026-10" …
  count  Int    @default(0)
  @@id([userId, key])
}
```

**Ghi chú:**
- Thẻ thuộc deck hệ thống được dùng chung; tiến độ riêng từng user nằm ở `CardProgress`, nên user không phải copy deck để học.
- User muốn chỉnh sửa deck hệ thống → "clone" sang deck riêng (`source = USER`).
- `cardCount` được cập nhật trong cùng transaction khi thêm/xoá thẻ.

---

## 4. Spaced repetition

- **Thuật toán:** FSRS (dùng thư viện `ts-fsrs`) — chính xác hơn SM-2, đang là chuẩn của Anki. Lưu `stability`, `difficulty`, `due`, `state` trong `CardProgress`.
- **Hàng đợi học hằng ngày** (`GET /study/queue`):
  1. Thẻ đến hạn ôn: `due <= now`, sắp xếp theo `due`.
  2. Thẻ mới: tối đa `dailyNewLimit − số thẻ mới đã học hôm nay` (tính theo `timezone` của user).
- **Quy đổi kết quả sang rating:**
  - Flip: user tự chọn Again/Hard/Good/Easy.
  - Multiple choice / Match: sai → AGAIN; đúng → GOOD (đúng nhanh dưới ngưỡng → EASY).
  - Dictation / Type answer: so khớp sau khi chuẩn hoá (lowercase, bỏ dấu câu, trim). Khoảng cách Levenshtein = 0 → GOOD, ≤ 1–2 ký tự (lỗi chính tả nhỏ) → HARD, còn lại → AGAIN.
- Mỗi câu trả lời: cập nhật `CardProgress` và ghi `ReviewLog` trong cùng một transaction.

**Chi tiết đã hiện thực** (`src/study/`):
- FSRS v6 mặc định của `ts-fsrs`, tỉ lệ nhớ mục tiêu 90%, bật fuzz (xê dịch ngẫu nhiên khoảng ôn để thẻ không dồn cùng ngày). `CardProgress` lưu thêm `scheduledDays`, `learningSteps`; `ReviewLog.prevState` ghi trạng thái trước khi trả lời. Lớp `Scheduler` bọc thư viện, phần còn lại không phụ thuộc kiểu của `ts-fsrs`.
- **Thẻ mới hôm nay** = số `ReviewLog` có `prevState = NEW` từ 0h theo `timezone` của user. Giới hạn reset lúc nửa đêm giờ địa phương.
- **Phạm vi hàng đợi:** có `deckId` → deck đó (đọc được, kể cả deck hệ thống, học trực tiếp không cần clone). Không có `deckId` → thẻ đến hạn ở mọi deck đọc được; thẻ mới từ deck của mình và deck đã bắt đầu học. Có `pathId` → mọi deck của lộ trình: thẻ đến hạn trước, rồi thẻ mới theo thứ tự deck trong lộ trình; vẫn theo giới hạn thẻ mới mỗi ngày. Gửi cả `deckId` và `pathId` → 400 `STUDY_SCOPE_CONFLICT`.
- **Ngưỡng trả lời nhanh:** < 3 giây (trắc nghiệm/ghép cặp) → EASY. **Lỗi chính tả cho phép:** 0 ký tự với từ ≤ 4 chữ, 1 với ≤ 8, 2 với dài hơn. Chuẩn hoá Unicode NFC, giữ dấu tiếng Việt ("ban" ≠ "bán").
- **Câu hỏi theo chế độ** (`POST /study/sessions`, không trả đáp án trừ FLIP):
  - `FLIP`: hiện term, kèm cả thẻ để lật, và `previews` = ngày ôn tiếp theo cho từng nút Again/Hard/Good/Easy.
  - `MULTIPLE_CHOICE`: hiện term, 4 phương án nghĩa (3 nghĩa sai lấy ngẫu nhiên trong cùng deck; deck nhỏ thì ít phương án hơn). Gửi lại đúng chuỗi đã chọn.
  - `MATCH`: hiện các term, `matchChoices` = mọi nghĩa trong phiên, xáo trộn.
  - `TYPE_ANSWER`: hiện nghĩa, gõ term; có `answerLength`.
  - `DICTATION`: nghe rồi gõ term. Không có `audioUrl` thì trả `speakText` để frontend đọc bằng speech synthesis của trình duyệt (không hiển thị).
  - `MIXED` (giao diện gọi là "Hỗn hợp"): mỗi câu một chế độ. Thẻ mới luân phiên FLIP, MULTIPLE_CHOICE; thẻ đã học luân phiên MULTIPLE_CHOICE, TYPE_ANSWER, DICTATION; không có MATCH. Mỗi câu trả `mode` thật của nó; `ReviewLog.mode` cũng ghi chế độ thật.
- **Phiên học:** `POST /study/sessions` lưu một `StudySession` và trả `id` (`null` khi không có câu hỏi). Gửi `sessionId` kèm mỗi câu trả lời; client không gửi vẫn được chấm như cũ nhưng không có coin. Lỗi: 404 `STUDY_SESSION_NOT_FOUND`, 400 `STUDY_SESSION_MISMATCH` (thẻ ngoài phiên, hoặc sai chế độ), 409 `STUDY_SESSION_COMPLETED`.
- **Hoàn thành và coin:** `POST /study/sessions/:id/complete` yêu cầu mọi thẻ còn tồn tại trong phiên đã được trả lời (thiếu → 409 `STUDY_SESSION_INCOMPLETE`). Điểm tính theo câu trả lời đầu tiên của mỗi thẻ; trả lời sai vẫn được coin. Mức thưởng: FLIP 5, MULTIPLE_CHOICE 10, MATCH 10, TYPE_ANSWER 10, DICTATION 15, MIXED 20; phiên có n < 5 thẻ được `ceil(mức × n / 5)`. Đánh dấu hoàn thành, ghi sổ và cộng số dư nằm trong một transaction; gọi lại hay gọi đồng thời chỉ cộng một lần và trả đúng kết quả đã lưu.
- **Luyện tự do** (`isPractice`): `pool: "ALL"` lấy mọi từ trong phạm vi (đến hạn, rồi đã học theo thứ tự ngẫu nhiên, rồi chưa học, không theo giới hạn từ mới mỗi ngày); `replayOf` làm lại các từ của một phiên cũ. Từ đã học mà chưa tới hạn giữ nguyên lịch ôn (`rescheduled: false`) vì ôn sớm theo ý thích không phản ánh trí nhớ; câu trả lời vẫn ghi `ReviewLog`. Các phiên này cho tối đa 100 coin mỗi ngày địa phương (`PRACTICE_DAILY_COINS`), khoá dòng `User` khi tính nên hoàn thành đồng thời không vượt mức.
- **Gợi ý** (`src/study/hints.ts`): `TYPE_ANSWER`, `DICTATION` có `pattern` và `maxHints`. `POST /study/hints` mở thêm một chữ, tối đa 3 lần, đếm ở server trong `StudyHint`. Đúng sau khi dùng gợi ý thì rating cao nhất là HARD.
- **6 cấp ghi nhớ** (`src/study/levels.ts`) suy ra từ trạng thái FSRS, không lưu riêng: 1 đang học/học lại; còn lại theo khoảng ôn 1–3, 4–9, 10–20, 21–59, từ 60 ngày. Cấp 5 và 6 cộng lại bằng `matureCards`.
- **Bài luyện đặc biệt** (luật ở `src/study/session-rules.ts`; tên, hình và cách chơi do frontend quyết). Mặc định `pool: "ALL"`, không nằm trong `MIXED`:
  - `RHYTHM_TYPE` (thấy từ và gõ lại), `QUICK_CHOICE` (như trắc nghiệm, không có EASY), `WORD_BUILD` (ghép `letters`, phải đúng hết; chỉ từ có 3–20 chữ): ba game có điểm. Mỗi câu đúng 100 điểm, thưởng nhanh tới 50, thưởng chuỗi đúng tới 50; chỉ tính câu trả lời đầu của mỗi từ. Kết thúc sớm được bằng `POST /study/sessions/:id/complete {early: true}`, coin tính theo số từ đã trả lời.
  - `TRANSLATE`: dịch `exampleTrans` sang câu mẫu `example`, so từng từ. Sai 1 từ (câu từ 5 từ) hoặc 2 từ (từ 12 từ) vẫn đúng, HARD. Câu đúng nghĩa nhưng khác câu mẫu vẫn bị chấm sai.
  - `PRONUNCIATION`: nhận chữ do trình duyệt nghe được, kèm `alternatives`. Backend không nhận âm thanh.
  - `RHYTHM_TYPE`, `TRANSLATE`, `PRONUNCIATION` không đo trí nhớ nghĩa nên không đổi lịch của từ đã học, và từ mới được HARD là cao nhất. Từ đến hạn vì vậy vẫn đến hạn, nên các phiên này luôn là luyện tự do để mức 100 coin mỗi ngày có tác dụng.
  - Coin: RHYTHM_TYPE 10, QUICK_CHOICE 10, WORD_BUILD 15, TRANSLATE 20, PRONUNCIATION 10.
- **Lịch sử luyện tập:** `GET /study/sessions` trả các phiên đã hoàn thành, mới nhất trước. Số liệu không đổi khi thẻ hay deck bị xoá sau đó. `deckId` và `deckTitle` là `null` nếu học nhiều deck, deck đã xoá, hoặc chủ deck đã chuyển sang riêng tư. Phiên học cả lộ trình có `pathId` và `pathTitle`.
- **Từ không vào phiên** (`leftOut` trong kết quả `POST /study/sessions`, `null` khi `replayOf`): số từ trong phạm vi hợp chế độ mà không có trong phiên, chia theo lý do: `notDue` (đã học, chưa đến hạn), `dailyNewLimit` (từ mới vượt hạn mức hôm nay), `sessionLimit` (vượt `limit`). Với `pool: "QUEUE"` mặc định, bộ 23 từ mới chỉ ra 20 câu vì `limit` mặc định 20 và `dailyNewLimit` mặc định 20; muốn học cả bộ thì gửi `pool: "ALL"` với `limit` (tối đa 100) không nhỏ hơn số từ.
- **Ngữ cảnh** (`Card.context`): hiện trong `prompt.context` chỉ khi prompt là term (FLIP, MULTIPLE_CHOICE, QUICK_CHOICE, MATCH, PRONUNCIATION), không bao giờ ở chế độ gõ hay ghép chữ vì câu chứa đáp án.
- `POST /study/answers` trả `{ correct, rating, expected, distance?, state, due, scheduledDays, card }`, `card` là cả thẻ để hiện mọi mặt sau khi trả lời (chế độ gõ gộp với flashcard); lỗi `STUDY_RATING_REQUIRED` (FLIP thiếu rating), `STUDY_ANSWER_REQUIRED`, `CARD_NOT_FOUND`.

---

## 5. API (REST, prefix `/api/v1`)

### Auth
| Method | Path | Mô tả |
|---|---|---|
| POST | `/auth/google` | Nhận `idToken` Google, xác thực, trả access + refresh token |
| POST | `/auth/apple` | Tương tự với Apple identity token |
| POST | `/auth/refresh` | Đổi refresh token (rotation) |
| POST | `/auth/logout` | Thu hồi refresh token |

Access token JWT sống 15 phút; refresh token sống 30 ngày, lưu dạng hash, xoay vòng mỗi lần dùng.

**Chi tiết đã hiện thực** (`src/auth/`):
- Refresh token nằm trong cookie `eq_refresh` (`HttpOnly; SameSite=Lax; Path=/`, `Secure` ở production, `Domain` = `COOKIE_DOMAIN`). Body của `/auth/google` và `/auth/refresh` chỉ trả access token.
- Đăng nhập Google: xác minh `idToken` với `GOOGLE_CLIENT_ID`, bắt buộc email đã verify. Gặp lại cùng `sub` → đăng nhập; email đã tồn tại → liên kết identity mới vào user đó; còn lại → tạo user + subscription FREE.
- **Danh sách email được đăng nhập** (`AUTH_ALLOWED_EMAILS`, cách nhau bằng dấu phẩy, không phân biệt hoa thường; để trống = không giới hạn): email ngoài danh sách bị 403 `AUTH_EMAIL_NOT_ALLOWED` ở `/auth/google` và không tạo tài khoản. Khi tài khoản ngoài danh sách gọi `/auth/refresh`, mọi phiên của tài khoản đó bị thu hồi và trả 401 `AUTH_INVALID_REFRESH_TOKEN`. Access token đã cấp vẫn dùng được tới khi hết hạn. Giá trị không phải danh sách email hợp lệ thì server không khởi động. Nếu email của tài khoản Google đã đổi so với lúc đăng ký, cả email cũ (đang lưu) lẫn email mới đều phải có trong danh sách.
- Rotation: mỗi lần refresh, token cũ bị thu hồi. Dùng lại token đã thu hồi **trong vòng 30 giây** (hai tab refresh cùng lúc) → chỉ trả 401; **sau 30 giây** → coi là bị đánh cắp, thu hồi mọi phiên của user.
- Mọi route mặc định cần đăng nhập (guard toàn cục); route công khai đánh dấu `@Public()`.
- Mã lỗi cho frontend: `AUTH_MISSING_TOKEN`, `AUTH_INVALID_TOKEN` (→ gọi `/auth/refresh` rồi thử lại 1 lần), `AUTH_INVALID_REFRESH_TOKEN` (→ về màn đăng nhập), `AUTH_USER_NOT_FOUND`, `AUTH_INVALID_GOOGLE_TOKEN`, `AUTH_EMAIL_NOT_VERIFIED`, `AUTH_EMAIL_NOT_ALLOWED`, `AUTH_GOOGLE_NOT_CONFIGURED`.

### User
| Method | Path | Mô tả |
|---|---|---|
| GET | `/me` | Thông tin user + gói + quota + `coinBalance` |
| PATCH | `/me` | Cập nhật tên, ngôn ngữ mẹ đẻ/đang học, giới hạn thẻ mới, timezone |
| DELETE | `/me` | Xoá tài khoản |
| GET / PATCH | `/me/settings` | Cài đặt luyện tập: âm thanh, giờ mỗi câu, tự chuyển câu (`src/settings/`) |

- **Hồ sơ trong `/me/settings`** (`src/settings/`): ngày thi (`examDate`, `examName`), giọng và tốc độ đọc (`speechVoice`, `speechRate`). `daysUntilExam` chỉ để đọc, đếm từ hôm nay theo múi giờ của user. Gửi chuỗi rỗng cho `examName` hay `speechVoice` cũng là xoá.

### Decks & Cards
| Method | Path | Mô tả |
|---|---|---|
| GET | `/decks` | Deck của tôi (phân trang, lọc theo ngôn ngữ) |
| POST | `/decks` | Tạo deck |
| GET | `/decks/:id` | Chi tiết deck + tiến độ của tôi |
| PATCH / DELETE | `/decks/:id` | Sửa / xoá (chỉ chủ sở hữu) |
| POST | `/decks/:id/clone` | Clone deck hệ thống/public sang deck của tôi |
| GET | `/cards?q=&status=&deckId=&page=&pageSize=` | Từ của mọi deck, mới nhất trước, có tìm kiếm và lọc |
| GET | `/decks/:id/cards` | Danh sách thẻ |
| POST | `/decks/:id/cards` | Thêm thẻ (một hoặc nhiều) |
| POST | `/decks/:id/cards/import` | Import CSV / dán văn bản "term - definition" |
| GET | `/decks/:id/export` | Xuất CSV |
| PATCH / DELETE | `/cards/:id` | Sửa / xoá thẻ |

**Chi tiết đã hiện thực** (`src/decks/`, `src/cards/`):
- **Quyền:** đọc được deck của mình, deck hệ thống (`source = SYSTEM`) và deck `PUBLIC`/`UNLISTED` của người khác. Chỉ chủ sở hữu sửa/xoá; admin sửa được deck hệ thống. Deck `PRIVATE` của người khác trả 404 `DECK_NOT_FOUND` (không lộ là có tồn tại); deck đọc được nhưng không sửa được trả 403 `DECK_FORBIDDEN`. `isOwner` trong response cho frontend biết có hiện nút sửa không.
- **Clone:** tạo deck mới `PRIVATE`, `source = USER` của người gọi, copy toàn bộ thẻ theo thứ tự; sửa bản copy không ảnh hưởng bản gốc.
- **Giới hạn:** 5.000 thẻ/deck (422 `DECK_CARD_LIMIT`), 500 thẻ/lần thêm, 2.000 dòng/lần import (422 `IMPORT_TOO_LARGE`), nội dung import ≤ 1 triệu ký tự (body JSON tối đa 4MB).
- **Thêm thẻ** luôn nối vào cuối deck; `Deck.cardCount` cập nhật trong cùng transaction, khoá dòng deck để các request đồng thời không trùng `position` hay vượt giới hạn.
- **Import** nhận JSON `{ content, delimiter?, hasHeader?, dryRun? }` (frontend đọc file rồi gửi text). Hỗ trợ TSV (Quizlet/Excel), CSV có dấu ngoặc kép, dấu `;`, và dòng `term - definition`; tự nhận dạng nếu `delimiter = auto`. Không có header thì cột theo thứ tự `term, definition, phonetic, partOfSpeech, example, exampleTrans, note, context` (`context` thêm sau nên đứng cuối); có header thì nhận cả tên tiếng Anh lẫn tiếng Việt (`từ`, `nghĩa`, `phiên âm`, `ngữ cảnh`, …). Dòng lỗi được bỏ qua và trả về kèm số dòng; `dryRun = true` chỉ trả bản xem trước. CSV hỏng (ngoặc kép không đóng) → 400 `IMPORT_PARSE_ERROR`.
- **Danh sách thẻ** (`GET /decks/:id/cards`) kèm `progress` của **chính người gọi** cho từng thẻ (`state`, `due`, `lastReview`, `reps`, `lapses`), `null` nếu chưa học. Các endpoint thêm/sửa thẻ vẫn trả `CardDto` không có `progress`.
- **Sửa thẻ:** gửi chuỗi rỗng cho trường tuỳ chọn (`phonetic`, `example`, `note`, …) để xoá trường đó.
- **Từ của mọi deck** (`GET /cards`): cùng phạm vi với `GET /stats/overview`, tức deck của mình và deck đọc được đã học ít nhất một thẻ. `deckId` chỉ lọc trong phạm vi đó, nên deck đọc được mà chưa học cho danh sách rỗng; deck không đọc được → 404 `DECK_NOT_FOUND`. `q` tìm trong từ và nghĩa, không phân biệt hoa thường. `status`: `mastered` (như `matureCards`), `unmastered` (còn lại, gồm cả từ chưa học), `due`, `new`. `total` tính sau khi lọc; `counts` tính trên toàn phạm vi.
- **Ghi chú** (`note`) là của thẻ, không phải của từng người: ai đọc được deck cũng thấy, và sao chép deck thì chép theo.
- **Xuất CSV:** cột giống import, có dòng tiêu đề và BOM. Ô bắt đầu bằng `=`, `+`, `-`, `@` được thêm `'` ở trước để bảng tính không chạy như công thức; import tự bỏ dấu này.

### Thư mục & Cộng đồng
| Method | Path | Mô tả |
|---|---|---|
| GET / POST | `/folders` | Thư mục của tôi / tạo thư mục |
| GET / PATCH / DELETE | `/folders/:id` | Chi tiết kèm deck / sửa / xoá (deck bên trong vẫn còn) |
| POST | `/folders/:id/clone` | Sao chép thư mục và các deck xem được, tất cả thành riêng tư |
| GET | `/community/decks?q=&sort=featured\|newest` | Deck `PUBLIC` của mọi người |
| GET | `/community/folders?q=` | Thư mục `PUBLIC` |
| PUT / DELETE | `/decks/:id/vote` | Bình chọn / bỏ bình chọn |

**Chi tiết đã hiện thực** (`src/folders/`, `src/community/`):
- Mỗi deck nằm trong tối đa một thư mục (`Deck.folderId`), đổi bằng `PATCH /decks/:id`. Chỉ vào được thư mục của chính chủ deck. `folderId` không trả cho người khác.
- **Quyền của thư mục và của deck độc lập nhau.** Người khác mở thư mục được chia sẻ chỉ thấy các deck không `PRIVATE`, nên chia sẻ thư mục không làm lộ deck riêng tư. Muốn đổi luôn các deck bên trong thì `PATCH /folders/:id` với `applyToDecks: true`.
- Mỗi người một phiếu cho mỗi deck công khai của người khác (`DeckVote`). "Nổi bật" xếp theo số phiếu rồi tới `publishedAt`, lần gần nhất deck chuyển sang công khai.
- Người khác chỉ thấy `PublicUserDto` (`src/users/public-user.ts`), không bao giờ có email.
- Lỗi: 404 `FOLDER_NOT_FOUND`, 403 `FOLDER_FORBIDDEN`, 422 `FOLDER_LIMIT` (200 thư mục), 400 `DECK_VOTE_OWN`, 400 `DECK_NOT_PUBLIC`.

### Catalog / Lộ trình
| Method | Path | Mô tả |
|---|---|---|
| GET | `/paths?group=&pinned=` | `{groups, items}`: luôn đủ 8 nhóm kèm số lộ trình, và các lộ trình theo bộ lọc kèm tiến độ của người gọi |
| GET | `/paths/:slug` | Chi tiết lộ trình + danh sách deck theo thứ tự, kèm tiến độ từng deck |
| PUT / DELETE | `/paths/:slug/pin` | Ghim / bỏ ghim, gọi lại nhiều lần được (204) |

- **Nhóm** là danh sách cố định trong `src/paths/path-groups.ts`: Theo level, THPT, IELTS, IELTS Nâng cao, TOEIC, Người nổi tiếng khuyên dùng, Người đi làm & Chuyên ngành, THCS & Tiểu học. Nhóm chưa có lộ trình vẫn được trả về với `pathCount = 0`.
- **Tiến độ** không lưu riêng mà tính từ `CardProgress`: `progressPercent` = số thẻ đã thuộc (`REVIEW`, khoảng ôn ≥ 21 ngày, cùng định nghĩa với `/stats`) / tổng số thẻ, làm tròn xuống. Mọi deck đều mở, không có khoá PRO.
- **Học:** từng deck qua `deckId`, cả lộ trình qua `pathId` của `/study/queue` và `/study/sessions`.
- Lỗi: 404 `PATH_NOT_FOUND`.

**Seed lộ trình** (`npm run db:seed`, mã ở `prisma/seed/`): mỗi file `prisma/seed/paths/*.json` là một lộ trình. Thêm lộ trình là thêm file, không sửa code.
- Hiện có bốn lộ trình: IELTS cơ bản theo chủ đề (10 deck, 200 từ), IELTS nâng cao theo chủ đề (8 deck, 160 từ), Cụm từ cho Writing Task 2 (6 deck, 90 cụm), Speaking hằng ngày (6 deck, 90 cụm). Phiên âm theo giọng Anh-Anh. Một từ chỉ nằm ở một lộ trình IELTS.
- ID của lộ trình, deck và thẻ suy ra từ `slug`, `key` của deck và từ, nên chạy lại chỉ cập nhật đúng dòng cũ, không tạo trùng và không mất tiến độ. Đừng đổi `slug` hay `key` sau khi đã seed.
- Mỗi thẻ có thể có `"context"` (tùy chọn): câu ngữ cảnh tiếng Việt chèn nguyên từ tiếng Anh. Nếu có thì phải chứa từ đó.
- Sửa chính tả của một từ: đổi `term` và thêm `"key": "<từ cũ>"` để giữ tiến độ của thẻ đó.
- Bỏ một từ khỏi file: thẻ bị xoá nếu chưa ai học, còn không thì giữ lại ở cuối deck. Bỏ một deck: deck rời lộ trình nhưng không bị xoá.
- `prisma/seed/content-check.spec.ts` (chạy cùng `npm test`) chặn thiếu trường, trùng từ, trùng nghĩa, trùng ví dụ trong một lộ trình, và ví dụ không chứa từ.
- Mọi file được kiểm tra trước khi ghi. Nội dung phải tự soạn, không chép danh sách từ hay câu ví dụ từ nguồn có bản quyền.
- Không chạy tự động khi deploy. Script từ chối database không ở máy nếu thiếu `--allow-remote`.

### Study
| Method | Path | Mô tả |
|---|---|---|
| GET | `/study/queue?deckId=&pathId=&limit=` | Thẻ cần học hôm nay (ôn + mới) |
| POST | `/study/sessions` | Bắt đầu phiên học `{deckId? \| pathId?, pool?, mode, limit? (1–100, mặc định 20)}` hoặc `{replayOf, mode}` → trả câu hỏi đã sinh (vd 4 phương án trắc nghiệm) |
| GET | `/study/sessions?limit=` | Lịch sử luyện tập: các phiên đã hoàn thành (limit 1–50, mặc định 20) |
| POST | `/study/sessions/:id/complete` | Hoàn thành phiên, nhận coin |
| POST | `/study/answers` | Gửi câu trả lời `{cardId, mode, sessionId?, rating? , answer?, durationMs}` → kết quả đúng/sai + lịch ôn mới |
| POST | `/study/hints` | Mở thêm một chữ của đáp án `{sessionId, cardId}` |
| GET | `/study/summary` | Số thẻ đến hạn theo từng deck |
| GET | `/study/levels?deckId=` | Số từ ở 6 cấp ghi nhớ |
| GET | `/study/levels/words?level=&deckId=&q=` | Từ đã học theo cấp, sắp đến hạn trước |

### Stats
| Method | Path | Mô tả |
|---|---|---|
| GET | `/stats/overview` | Tổng thẻ đã thuộc, streak, độ chính xác |
| GET | `/stats/heatmap?from=&to=` | Số lượt ôn theo ngày |
| GET | `/stats/forecast` | Dự báo số thẻ đến hạn 30 ngày tới |
| GET | `/stats/practice?days=` | Kết quả các phiên đã hoàn thành, tổng và theo chế độ |

**Chi tiết đã hiện thực** (`src/stats/`): mọi "ngày" là ngày theo `timezone` trong hồ sơ user; Postgres đổi giờ UTC sang giờ địa phương khi gộp (`AT TIME ZONE`).
- `overview`: `totalCards` (thẻ trong deck của mình, cộng deck đọc được mà mình đã học ít nhất 1 thẻ; cùng phạm vi với `/study/summary`), `studiedCards`, `learningCards`, `matureCards` (đang ôn, khoảng ôn ≥ 21 ngày — "đã thuộc"), `dueCards`, `totalReviews`, `reviewsToday`, `accuracy30d` (tỉ lệ đúng 30 ngày, `null` nếu chưa ôn), `currentStreak` (chuỗi ngày học liên tiếp tính đến hôm nay, vẫn giữ nếu hôm qua có học), `longestStreak`, `shieldedDays` (ngày được tấm chắn bù trong 14 ngày gần nhất), `studiedToday`.
- `heatmap?from=&to=` (YYYY-MM-DD, mặc định 365 ngày đến hôm nay, tối đa 400 ngày, sai → 400 `STATS_INVALID_RANGE`): chỉ trả các ngày có lượt ôn.
- `forecast?days=` (1–365, mặc định 30): mỗi ngày một phần tử từ hôm nay; thẻ quá hạn cộng vào hôm nay; bỏ qua thẻ thuộc deck riêng tư của người khác.

### Cửa hàng & Xếp hạng
| Method | Path | Mô tả |
|---|---|---|
| GET | `/shop` | Số coin, danh mục kèm `isOwned` và `isEquipped`, tấm chắn đang có hiệu lực |
| POST | `/shop/items/:id/purchase` | Mua bằng coin, trả về như `GET /shop` |
| PUT | `/me/equipment` | Đổi ảnh đại diện, hình nền; `null` để tháo |
| GET | `/leaderboard?metric=sessions\|streak&period=week\|all` | Bảng xếp hạng |

**Chi tiết đã hiện thực** (`src/shop/`, `src/leaderboard/`, `src/stats/study-calendar.service.ts`):
- **Danh mục** nằm trong `src/shop/catalogue.ts`, không có trong database. Thêm vật phẩm là thêm một dòng và một hình ở frontend. Không đổi hay xoá `id` đã bán. Giá 0 thì ai cũng có sẵn.
- **Mua** nằm trong một transaction và khoá dòng `User`, nên mỗi người chỉ có một lượt mua chạy tại một thời điểm: gửi đồng thời chỉ trừ coin một lần. Ràng buộc duy nhất trên `ShopPurchase` và `CHECK ("coinBalance" >= 0)` là lớp chặn cuối.
- **Tấm chắn chuỗi ngày** có hiệu lực 14 ngày kể từ ngày mua, bù ngày đầu tiên không học trong khoảng đó. Ngày được bù giữ chuỗi nhưng không cộng vào độ dài. Chỉ lưu lượt mua; ngày được bù luôn tính lại từ các ngày đã học theo múi giờ hiện tại của user, nên `/stats/overview`, `/shop` và bảng xếp hạng luôn khớp nhau.
- **Xếp hạng:** `sessions` đếm phiên đã hoàn thành từ 5 câu, tuần bắt đầu 0 giờ thứ Hai theo múi giờ người gọi. `streak` dùng ngày học theo múi giờ của từng người, để khớp với thống kê của chính họ. Bằng giá trị thì bằng hạng. Tối đa 50 dòng, người gọi luôn có mặt.
- Lỗi: 404 `SHOP_ITEM_NOT_FOUND`, 409 `SHOP_ALREADY_OWNED`, 409 `SHOP_NOT_ENOUGH_COINS`, 400 `SHOP_WRONG_SLOT`, 403 `SHOP_NOT_OWNED`.

### Lớp học
| Method | Path | Ai | Mô tả |
|---|---|---|---|
| GET / POST | `/classes` | | Lớp tôi làm chủ hoặc tham gia / tạo lớp |
| POST | `/classes/join` | | Vào lớp bằng mã `{code}` |
| GET | `/classes/:id` | Thành viên | Chi tiết, thành viên, bài được giao kèm tiến độ của mình |
| PATCH / DELETE | `/classes/:id` | Chủ | Sửa / xoá lớp (deck và tiến độ học vẫn còn) |
| POST | `/classes/:id/code` | Chủ | Đổi mã, mã cũ hết dùng |
| POST | `/classes/:id/leave` | Thành viên | Rời lớp |
| DELETE | `/classes/:id/members/:userId` | Chủ | Xoá thành viên |
| POST | `/classes/:id/assignments` | Chủ | Giao `deckId` hoặc `pathId`, kèm `note`, `dueAt` |
| PATCH / DELETE | `/classes/:id/assignments/:assignmentId` | Chủ | Sửa ghi chú, hạn / bỏ bài |
| GET | `/classes/:id/progress` | Chủ | Tiến độ từng thành viên ở từng bài |

**Chi tiết đã hiện thực** (`src/classes/`):
- **Quyền:** người ngoài lớp, kể cả người đã rời hay bị xoá và admin của app, nhận 404 `CLASS_NOT_FOUND` ở mọi đường dẫn. Thành viên làm việc của chủ lớp nhận 403 `CLASS_FORBIDDEN`. Thành viên không thấy email, tiến độ của nhau hay mã lớp.
- **Xoá thành viên không tự đổi mã:** người đó còn mã cũ thì vào lại được, muốn chặn hẳn thì đổi mã.
- **Bài giao không cấp quyền đọc deck.** Deck phải là `UNLISTED`, `PUBLIC` hoặc deck hệ thống, và vẫn theo quyền hiện tại của deck: chuyển về riêng tư thì `isAvailable = false` với cả lớp, chỉ chủ deck còn thấy tên. Xoá deck thì bài mất theo.
- **Tiến độ** tính từ `CardProgress`, không lưu riêng, gồm cả từ đã học trước khi giao. `progressPercent` ở đây là số thẻ **đã học** / tổng số thẻ (khác với `/paths`, tính theo thẻ đã thuộc). `completedAt` là lần học đầu tiên của thẻ cuối cùng, lấy từ `ReviewLog`, nên ôn lại sau hạn không làm bài thành trễ. Thêm thẻ vào deck thì bài trở lại chưa xong.
- **Giới hạn:** 50 người mỗi lớp (gồm chủ), 20 lớp mỗi chủ, 100 bài mỗi lớp; kiểm tra sau khi khoá dòng nên gửi đồng thời không vượt được.
- Lỗi: 404 `CLASS_CODE_INVALID`, `CLASS_MEMBER_NOT_FOUND`, `CLASS_ASSIGNMENT_NOT_FOUND`; 409 `CLASS_FULL`, `CLASS_OWNER_CANNOT_LEAVE`, `CLASS_ALREADY_ASSIGNED`; 422 `CLASS_LIMIT`, `CLASS_ASSIGNMENT_LIMIT`; 400 `CLASS_ASSIGNMENT_TARGET`, `CLASS_DECK_PRIVATE`.

### AI tạo từ
| Method | Path | Mô tả |
|---|---|---|
| GET | `/ai/words/quota` | Lượt còn lại hôm nay: `{configured, limit, used, remaining, resetsAt}` |
| POST | `/ai/words` | `{text, count?, selectedWords?}` → từ nháp để xem trước, không lưu gì |

- `text` (≤ 2000 ký tự) là chủ đề hoặc đoạn văn. `count` 1–50. `selectedWords` (≤ 50 từ bôi đen) → chỉ tạo đúng các từ đó, nghĩa theo đoạn văn; từ AI không làm được nằm trong `missingWords`.
- Lưu bằng `POST /decks/:id/cards` có sẵn.
- **Giới hạn mỗi ngày:** `AI_DAILY_LIMIT` lượt thành công mỗi người (mặc định 20), đếm trong `UsageCounter` với key `ai_words:YYYY-MM-DD` theo `timezone` của user. Lượt được giữ chỗ trước khi gọi AI nên gửi đồng thời không vượt được; gọi lỗi thì trả lại lượt.
- Lỗi: 503 `AI_NOT_CONFIGURED`, 429 `AI_DAILY_LIMIT`, 504 `AI_TIMEOUT`, 502 `AI_FAILED`, 422 `AI_NO_WORDS`.

### AI khác (thiết kế cũ, chưa làm)
| Method | Path | Mô tả |
|---|---|---|
| POST | `/media/uploads` | Lấy presigned URL để upload ảnh |
| POST | `/ai/jobs/image-to-cards` | `{imageKey, frontLang, backLang}` → tạo job |
| POST | `/ai/jobs/text-to-cards` | `{text \| topic, count, level}` → tạo job |
| GET | `/ai/jobs/:id` | Trạng thái & kết quả (danh sách thẻ nháp) |
| POST | `/ai/jobs/:id/accept` | Lưu thẻ nháp (đã chỉnh) thành deck |
| POST | `/ai/paths` | Sinh lộ trình cá nhân hoá theo mục tiêu/trình độ |
| POST | `/conversations` | Bắt đầu hội thoại `{scenario, language, level}` |
| POST | `/conversations/:id/messages` | Gửi tin nhắn, trả lời stream qua SSE kèm gợi ý sửa lỗi |
| GET | `/conversations/:id` | Lịch sử hội thoại |

### Subscription
| Method | Path | Mô tả |
|---|---|---|
| GET | `/plans` | Danh sách gói & giá |
| POST | `/subscriptions/checkout` | Tạo phiên thanh toán (VNPay/MoMo/Stripe) |
| POST | `/subscriptions/webhooks/:provider` | Nhận webhook thanh toán (xác minh chữ ký) |
| POST | `/subscriptions/iap/verify` | Xác minh receipt Apple / Google Play |

**Tìm kiếm** (`textSearch` trong `src/common/search.ts`): không phân biệt hoa thường, kể cả chữ có dấu. `ILIKE` chỉ làm được việc này khi locale của database hỗ trợ (locale `C` thì không), nên hàm thử thêm dạng thường, HOA và Viết Hoa của từng từ.

**Quy ước chung:** phân trang `?page=&pageSize=` (hoặc cursor cho danh sách dài), lỗi dạng `{ statusCode, code, message }`, validate bằng `class-validator`, tài liệu bằng Swagger tại `/docs`.

---

## 6. Lớp AI

**Đã hiện thực** (`src/ai/`), hiện chỉ có tạo từ:
- `AiProvider` là lớp trừu tượng có `generateWords`. `AnthropicAiProvider` gọi Claude, `FakeAiProvider` trả từ mẫu cho test và khi dev (`AI_PROVIDER=fake`, bị bỏ qua ở production). Không có key → `UnconfiguredAiProvider`, phần còn lại của app chạy bình thường. Đổi nhà cung cấp: thêm một lớp và chọn nó trong `AiModule`.
- Văn bản người dùng dán vào chỉ được gửi dưới dạng dữ liệu JSON trong tin nhắn `user`, model không có tool nào. System prompt yêu cầu không làm theo chỉ dẫn nằm trong văn bản.
- Output theo JSON schema, rồi `cleanWords` kiểm tra lại bằng zod: bỏ từ thiếu hoặc quá dài, từ trùng, từ ngoài danh sách đã chọn. AI viết thêm `context` (câu tiếng Việt chèn nguyên term); câu không chứa term thì bỏ.
- Chi phí mỗi lần gọi bị chặn bởi `AI_MAX_OUTPUT_TOKENS` (tính cả phần model suy nghĩ) và `AI_TIMEOUT_SECONDS` (tính cả lần thử lại). Log chỉ ghi số token và lý do dừng, không ghi nội dung.
- `AI_MODEL` phải là model Claude hỗ trợ structured outputs và `effort`.

**Thiết kế cũ** cho các tính năng AI khác:

```ts
interface AiProvider {
  generateCards(input: {
    source: { type: 'image'; url: string } | { type: 'text'; text: string } | { type: 'topic'; topic: string };
    frontLang: string; backLang: string; count: number; level?: string;
  }): Promise<DraftCard[]>;

  chat(input: {
    scenario: string; language: string; level?: string;
    history: { role: 'user' | 'assistant'; content: string }[];
  }): AsyncIterable<ChatChunk>;          // stream text + corrections

  planPath(input: { goal: string; language: string; level: string; minutesPerDay: number }): Promise<PathPlan>;
}
```

- Provider cụ thể đăng ký qua NestJS DI, chọn bằng biến môi trường `AI_PROVIDER`. Có `FakeAiProvider` cho dev/test.
- Output luôn có cấu trúc (JSON schema / tool use) và validate bằng zod trước khi lưu.
- Ảnh → cần model có vision; nếu provider không hỗ trợ thì OCR trước rồi gọi `text`.

---

## 7. Phân quyền & giới hạn gói

- `JwtAuthGuard` toàn cục, `@Public()` cho route không cần đăng nhập.
- `@RequiresPlan('PREMIUM')` + `PlanGuard` cho route AI.
- `QuotaService` dùng `UsageCounter` (vd Premium: 500 thẻ AI/tháng, 200 tin nhắn hội thoại/ngày — con số chốt sau) để chặn lạm dụng chi phí AI.
- Kiểm tra quyền sở hữu deck/thẻ ở tầng service (không dựa vào client).
- Rate limit bằng `@nestjs/throttler` + Redis.

---

## 8. Hạ tầng & vận hành

### Hosting (production)

Mọi thứ đặt ở **region Singapore**, gần người dùng Việt Nam; API và DB phải cùng region. **Không dùng Cloudflare** (chốt ngày 2026-10-11).

| Thành phần | Dịch vụ | Ghi chú |
|---|---|---|
| API NestJS + worker BullMQ | Railway / Render / Fly.io (chọn khi deploy) | Chạy dạng container; API và worker là 2 process từ cùng một image |
| PostgreSQL | Neon | `DATABASE_URL` đi qua pooler cho app, `DIRECT_URL` kết nối thẳng cho `prisma migrate` |
| Redis | Upstash | Cache, rate limit, hàng đợi BullMQ |
| Lưu file (ảnh upload, audio TTS) | AWS S3 `ap-southeast-1` (mặc định) | Code chỉ dùng API chuẩn S3 (`@aws-sdk/client-s3`), đổi nhà cung cấp qua `S3_ENDPOINT` mà không sửa code |
| Frontend Next.js | Vercel | Thuộc repo frontend |

### Môi trường & quy trình deploy

Hai môi trường, tách biệt hoàn toàn:

| | Localhost (dev) | Production |
|---|---|---|
| API | `http://localhost:4000` | `https://api.duckman.io.vn` |
| Frontend | `http://localhost:3000` | `https://duckman.io.vn` |
| Database | Postgres trong `docker compose` (hoặc 1 branch DB riêng trên Neon) | Neon, Singapore — DB riêng, không bao giờ dùng chung với dev |
| Redis | `docker compose` | Upstash |
| Biến môi trường | File `.env` (copy từ `.env.example`, gitignored) | Đặt trên dashboard của nền tảng hosting; `PRODUCTION_DIRECT_URL`, `DEPLOY_HOOK_URL` đặt trong GitHub Environment `production` |
| `NODE_ENV` | `development` (log dạng pretty) | `production` (log JSON) |

E2E test dùng database riêng thứ ba, `englishquizz_test` (cùng container Postgres ở máy; container Postgres tạm trong CI). Test tự tạo và migrate DB này, và từ chối chạy nếu tên DB không kết thúc bằng `_test`.

**Luồng code → production** (`.github/workflows/ci.yml`):

```
feature branch ──push/PR──► CI verify: lint · typecheck · unit test · e2e test · build · docker build
                                    │ tất cả pass + review
                                    ▼
                         merge vào main ──► CI verify lại
                                    │ pass
                                    ▼
                         deploy: prisma migrate deploy (DB production) ──► gọi deploy hook của hosting
```

- Job deploy chỉ chạy khi repository variable `PRODUCTION_DEPLOY=true` (bật sau khi đã chọn hosting và thêm secret).
- Chỉ nhánh `main` được deploy; bất kỳ bước nào fail thì dừng, production giữ nguyên bản cũ.
- Bật branch protection cho `main` trên GitHub: bắt buộc PR + check `verify` pass, cấm push thẳng.
- Trên nền tảng hosting: tắt auto-deploy khi push (deploy chỉ chạy qua hook từ CI).
- Migration chạy trước khi deploy code mới, nên migration phải tương thích ngược (thêm cột trước, xoá cột ở release sau).

### Tên miền

Tên miền `duckman.io.vn`, mua và quản lý DNS tại **Nhân Hòa**.

| Địa chỉ | Trỏ tới | Bản ghi DNS |
|---|---|---|
| `duckman.io.vn`, `www.duckman.io.vn` | Frontend (Vercel) | A / CNAME theo hướng dẫn của Vercel |
| `api.duckman.io.vn` | Backend NestJS | CNAME tới domain của Railway/Render/Fly |
| `cdn.duckman.io.vn` (tuỳ chọn) | Bucket S3 chứa ảnh/audio | CNAME |

- SSL do Vercel và nền tảng hosting backend cấp tự động.
- `CORS_ORIGINS=https://duckman.io.vn,https://www.duckman.io.vn` (thêm `http://localhost:3000` khi dev).
- Cookie refresh token: `Domain=.duckman.io.vn; Path=/; HttpOnly; Secure; SameSite=Lax`, để cả `api.` lẫn server Next.js đọc được.

Khi có nhiều người dùng: chuyển Postgres sang AWS RDS / DigitalOcean nếu cần; Prisma dùng được với cả hai nên gần như không phải sửa code.

- **Config:** `.env` validate khi khởi động (`DATABASE_URL`, `DIRECT_URL`, `REDIS_URL`, `JWT_*`, `GOOGLE_CLIENT_ID`, `AUTH_ALLOWED_EMAILS`, `APPLE_*`, `S3_ENDPOINT`, `S3_BUCKET`, `S3_*`, `CORS_ORIGINS`, `AI_PROVIDER`, `AI_API_KEY`, `AI_MODEL`, `AI_DAILY_LIMIT`, `AI_TIMEOUT_SECONDS`, `AI_MAX_OUTPUT_TOKENS`…).
- **Reverse proxy:** nền tảng hosting đứng trước app, nên bật `trust proxy` để rate limit lấy đúng IP người dùng.
- **Dev:** `docker-compose` gồm Postgres + Redis + MinIO.
- **Seed:** `npm run db:seed` nạp các lộ trình dựng sẵn từ file JSON (xem mục 5, Catalog / Lộ trình).
- **Log:** `pino` (nestjs-pino), có request id.
- **Test:** unit cho SRS/chấm dictation; e2e bằng Supertest với Postgres test container.
- **CI:** lint + typecheck + test + `prisma migrate diff` kiểm tra migration.

---

## 9. Câu hỏi còn mở

1. Thị trường mục tiêu: chỉ người Việt học tiếng Anh (như tên repo "EnglishQuizz") hay nhiều ngôn ngữ? Ảnh hưởng tới `frontLang/backLang` và dữ liệu seed.
2. ~~Client: web, mobile, hay cả hai?~~ → Web (Next.js). Tạm bỏ IAP Apple/Google; đăng nhập Apple chỉ làm nếu cần.
3. Cổng thanh toán: VNPay, MoMo, Stripe hay chỉ IAP?
4. ~~Nguồn dữ liệu cho lộ trình dựng sẵn?~~ → Tự soạn, không chép từ sách hay trang khác.
5. TTS phát âm: dùng dịch vụ nào (Google TTS, Azure, ElevenLabs) và cache audio thế nào.
6. Có cần đăng nhập email/mật khẩu ngoài Google/Apple không?
