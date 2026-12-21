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
| 4 | Biểu tượng emoji cho deck; xoá thẻ hàng loạt; tài liệu lớp học (thư mục, deck, deck của lộ trình) để thành viên sao chép; bảng xếp hạng lộ trình, `limit`/`me`/chuỗi hiện tại ở `/leaderboard`; vật phẩm hiệu ứng (meme khi đúng/sai, âm khi sai, âm gõ phím) |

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
  correctMemeId String?                     // hiệu ứng đang dùng: meme khi đúng, meme khi sai,
  wrongMemeId   String?                     // âm khi sai, âm gõ phím
  wrongSoundId  String?
  typingSoundId String?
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
  icon        String?                       // một trong 12 emoji (src/decks/deck-icons.ts); null = quyển sách mặc định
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
  parentId    String?                       // null = gốc; luôn là thư mục của cùng chủ, tối đa 5 cấp
  title       String
  description String?
  visibility  Visibility @default(PRIVATE)
  createdAt   DateTime   @default(now())
  updatedAt   DateTime   @updatedAt
  owner       User       @relation(fields: [ownerId], references: [id], onDelete: Cascade)
  parent      Folder?    @relation("FolderTree", fields: [parentId], references: [id], onDelete: SetNull)
  children    Folder[]   @relation("FolderTree")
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
  srsLevel     Int       @default(0)        // cấp SRS 0–5 (§4)
  nextReviewAt DateTime?                    // null = không bao giờ đến hạn (Lv5 với chu kỳ 0)
  srsLevelAt   DateTime  @default(now())    // lúc đổi cấp gần nhất; đổi chu kỳ Lv5 tính lại từ đây
  state      CardState @default(NEW)        // cột FSRS cũ: giữ lại, không dùng nữa
  due        DateTime  @default(now())
  stability  Float     @default(0)
  difficulty Float     @default(0)
  reps       Int       @default(0)
  lapses     Int       @default(0)
  lastReview DateTime?
  user       User @relation(fields: [userId], references: [id], onDelete: Cascade)
  card       Card @relation(fields: [cardId], references: [id], onDelete: Cascade)
  @@id([userId, cardId])
  @@index([userId, due])
  @@index([userId, nextReviewAt])
}

model LearnedCard {            // cờ "đã thuộc" do user tự đánh, tách khỏi cấp SRS
  userId    String
  cardId    String
  createdAt DateTime @default(now())
  @@id([userId, cardId])
}

model ReviewLog {              // lịch sử mỗi lần trả lời — phục vụ thống kê và tính coin
  id         String    @id @default(uuid())
  userId     String
  cardId     String
  mode       StudyMode
  rating     Rating
  correct    Boolean
  answer     String?                        // câu user gõ (dictation/type)
  durationMs Int?
  hintsUsed      Int?                       // số gợi ý đã dùng, quyết định coin của câu
  srsLevelBefore Int?                       // cấp trước khi trả lời; có giá trị = câu này đã đổi cấp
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
  srsLevel5Days      Int     @default(0)    // chu kỳ ôn Lv5: 0 (đã thuộc, không ôn), 15, 30, 45, 60
  user               User    @relation(fields: [userId], references: [id], onDelete: Cascade)
}

model StudyHint {              // số gợi ý đã dùng cho một câu của phiên
  sessionId String
  cardId    String
  count     Int
  positions Int[]  @default([])             // vị trí chữ đã mở (chọn ngẫu nhiên)
  @@id([sessionId, cardId])
}

model StudyMiss {              // Nối từ: một lần hết giờ, làm đứt chuỗi đúng
  id        String   @id @default(uuid())
  sessionId String
  createdAt DateTime @default(now())
}

model StudySession {           // một lượt luyện tập
  id           String      @id @default(uuid())
  userId       String
  deckId       String?                      // null nếu học nhiều deck, hoặc deck đã bị xoá
  pathId       String?                      // có giá trị nếu học cả lộ trình
  mode         SessionMode
  isPractice   Boolean     @default(false)  // luyện tự do: không đổi cấp SRS
  isSrs        Boolean     @default(false)  // phiên ôn SRS: câu trả lời đổi cấp
  cardIds      String[]
  coinsEarned  Int?                         // các số này và completedAt ghi một lần lúc hoàn thành
  coinsExpected Int?                        // coin tính từ câu trả lời, trước khi áp mức ngày
  totalCount   Int?
  correctCount Int?
  coinsCapped  Boolean     @default(false)  // coin bị giảm vì chạm DAILY_COIN_CAP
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

model ClassResource {          // tài liệu: FOLDER (folderId), DECK (deckId), PATH_DECK (deckId + pathId)
  id        String   @id @default(uuid())
  classId   String
  type      ClassResourceType
  folderId  String?
  deckId    String?
  pathId    String?
  note      String?
  createdAt DateTime @default(now())
  @@unique([classId, folderId])
  @@unique([classId, deckId])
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

- **Thuật toán: cấp SRS 0–5.** Từ đợt 2–3 cấp SRS thay FSRS. Các cột FSRS cũ vẫn còn trong `CardProgress` nhưng không dùng nữa, và thư viện `ts-fsrs` đã bị gỡ. Mỗi từ có `srsLevel`, `nextReviewAt` và `srsLevelAt`. Logic nằm ở `src/study/srs.ts`.
  - Khoảng ôn: Lv0 ôn ngay, Lv1 sau 1 ngày, Lv2 sau 3, Lv3 sau 7, Lv4 sau 14.
  - Lv5 theo chu kỳ của user (`UserSettings.srsLevel5Days`). Mặc định 0 = đã thuộc, không ôn nữa (`nextReviewAt = null`); có thể chọn 15, 30, 45 hoặc 60 ngày.
- **Đến hạn** khi `srsLevel = 0` hoặc `nextReviewAt <= now`. Mọi số liệu ở trang chủ, deck, lộ trình, lớp và thống kê đều tính theo cấp: "đến hạn" như trên, "đang học" = Lv0, "đã thuộc" (`matureCards`, `masteredCount`) = Lv5, "đã học" = có dòng `CardProgress`.
- **Chỉ phiên ôn SRS đổi cấp** (`StudySession.isSrs`). Câu trả lời đầu tiên của mỗi từ: đúng +1 (tối đa 5), sai −1 (tối thiểu 0). Ở Flashcard, user tự chọn cấp mới (`srsLevel` trong `POST /study/answers`). Cấp được lưu ngay lúc trả lời, nên dừng phiên giữa chừng vẫn giữ.
- **Luyện thường** (mọi phiên không phải SRS) không đổi cấp. Nếu từ chưa có trong SRS, nó được thêm ở Lv0.
- **Đổi chu kỳ Lv5** (`PUT /study/srs/settings`) tính lại `nextReviewAt` của mọi từ Lv5 = `srsLevelAt` + chu kỳ, hoặc `null` khi chu kỳ là 0.
- **Chuyển dữ liệu FSRS:** migration `20261220120000_srs_levels` chỉ thêm cột và chạy lại được nhiều lần.
  - NEW, LEARNING, RELEARNING → Lv0.
  - REVIEW theo `scheduledDays`: ≤1 → Lv1, ≤3 → Lv2, ≤7 → Lv3, ≤14 → Lv4, còn lại Lv5.
  - `nextReviewAt` lấy từ `due` cũ; riêng Lv5 là `null`.
- **Trường cũ:** DTO vẫn trả `state`, `due`, `scheduledDays`, `rating`, `rescheduled` cho client cũ (deprecated). Các giá trị này được suy ra từ cấp; `due` của từ không bao giờ đến hạn là 9999-12-31.

**Chi tiết đã hiện thực** (`src/study/`):
- **Hàng đợi** (`GET /study/queue`, `pool: "QUEUE"`):
  - Gồm từ đến hạn theo `nextReviewAt`, rồi từ mới, tối đa `dailyNewLimit` trừ số từ mới đã học hôm nay.
  - **Từ mới hôm nay** = số `ReviewLog` có `prevState = NEW` tính từ 0h theo `timezone` của user.
  - **Phạm vi:**
    - Có `deckId` → deck đó (deck đọc được, kể cả deck hệ thống).
    - Không có `deckId` → từ đến hạn ở mọi deck đọc được, cộng từ mới ở deck của mình và deck đã bắt đầu học.
    - Có `pathId` → mọi deck của lộ trình.
    - Gửi cả `deckId` và `pathId` → 400 `STUDY_SCOPE_CONFLICT`.
- **Phiên ôn SRS** (`POST /study/srs/sessions`):
  - Chỉ lấy từ đến hạn, theo `nextReviewAt` rồi `cardId`. Lọc được theo `deckId`, `level`, `q`.
  - `limit` từ 1 đến 100, mặc định 20.
  - `stepTypes` là 5 dạng câu cho 5 cấp đầu, mỗi dạng một trong CARD, QUIZ, CONTEXT, TYPE, LISTEN; mặc định QUIZ, QUIZ, TYPE, LISTEN, LISTEN. Mỗi câu trả `srsLevel` và `srsType`.
  - CONTEXT dùng `Card.context`; từ không có ngữ cảnh thì thành QUIZ.
- **Tổng quan SRS:**
  - `GET /study/srs/counts`: số từ mỗi cấp, số đến hạn, số Lv0.
  - `GET /study/srs/words`: danh sách 10 từ một trang, lọc theo `q`, `deckId`, `level`, `dueOnly`.
  - `PATCH /study/srs/level`: đặt cấp bằng tay; 404 `CARD_NOT_FOUND` nếu không đọc được thẻ.
  - `GET` và `PUT /study/srs/settings`: chu kỳ Lv5.
- **Cờ "đã thuộc"** (`LearnedCard`, trả ra là `isLearned`): tách khỏi cấp SRS.
  - `PATCH /cards/learned` đặt hàng loạt, 1–500 thẻ; 404 nếu có thẻ không đọc được.
  - `POST /study/sessions/:id/complete` nhận `learned[]`, chỉ áp cho thẻ trong phiên.
- **Trang Luyện tập** (`pool: "PRACTICE"`):
  - `deckIds` tối đa 10 deck. Không gửi thì lấy các deck đã học.
  - `learned`: `NOT_LEARNED` (mặc định), `LEARNED` hoặc `ALL`.
  - `order`: `RANDOM` (cố định theo `seed`) hoặc `SEQUENTIAL` (theo thứ tự deck rồi vị trí thẻ).
  - `limit` tối đa 200. Phiên trả `practice.nextCursor`; gửi lại qua `after` để lấy lượt kế tiếp.
  - `GET /study/practice/count` cho biết "N từ sẵn sàng".
  - Không được gửi kèm `deckId`/`pathId`/`replayOf` → `STUDY_SCOPE_CONFLICT`.
  - `pool: "ALL"` vẫn chạy như trước.
- **Làm lại** (`replayOf`): `wrongOnly: true` chỉ lấy các từ mà lần trả lời đầu bị sai. Phiên làm lại vẫn được coin như thường.
- **Câu hỏi theo chế độ** (không trả đáp án, trừ FLIP). Mỗi câu có thêm `partOfSpeech`, `exampleMasked` (câu ví dụ đã che từ cần đoán), `exampleTrans`, `srsLevel`. FLIP không còn `previews`.
  - `MULTIPLE_CHOICE`: 4 phương án nghĩa lấy trong cùng deck.
  - `MATCH`:
    - Câu được xáo trộn rồi chia thành `matchBoards`, mỗi bảng tối đa 8 cặp. Một bảng không chứa hai term hay hai nghĩa trùng nhau.
    - Ghép sai thì từ chưa chốt và được ghép lại; lần ghép đúng đầu tiên chốt từ đó. Gửi `""` nghĩa là bỏ, chốt sai.
    - `POST /study/sessions/:id/match-miss` ghi một lần hết giờ và làm đứt chuỗi đúng.
  - `TYPE_ANSWER`:
    - Chiều `VI_EN` (mặc định): thấy nghĩa, gõ term.
    - Chiều `EN_VI`: thấy term, gõ nghĩa. Dùng `promptReverse` và `patternReverse`.
    - Đổi chiều được giữa phiên, bằng `direction` gửi kèm câu trả lời và gợi ý.
  - `DICTATION`: nghe rồi gõ term. Thẻ không có `audioUrl` thì trả `speakText`.
  - `TRANSLATE`:
    - `pattern` dùng `*` cho mỗi chữ/số của câu đích; có `promptReverse`/`patternReverse` cho chiều ngược lại.
    - Chấm khớp chính xác sau chuẩn hoá: NFKC, chữ thường, bỏ dấu câu. Tiếng Anh bỏ dấu, tiếng Việt giữ dấu.
- **Chấm gõ** (`src/study/answer-check.ts`), không cho sai chính tả:
  - **Tiếng Anh:** không phân biệt hoa thường, bỏ khoảng trắng thừa, bỏ đuôi từ loại như "(n)".
  - **Tiếng Việt:** không phân biệt hoa thường. Nghĩa được tách theo `,` `;` `/`, đúng một nghĩa là đúng. Bỏ ngoặc và dấu câu. Gõ không dấu vẫn đúng.
- **Đúng hướng khi đang gõ** (`src/study/prefix-hashes.ts`): câu `TYPE_ANSWER`, `DICTATION`, `TRANSLATE` có `prefixSalt` (ngẫu nhiên theo từng câu), `prefixCap` (40) và `prefixHashes` (chiều gõ tiếng Anh) / `prefixHashesReverse` (chiều gõ tiếng Việt).
  - Mỗi hash là 8 ký tự hex đầu của SHA-256 `"<salt>:<tiền tố>"`, cho mọi tiền tố dài 1 đến 40 ký tự của mọi đáp án được chấp nhận (tiếng Việt: các nghĩa như `gradeVietnamese`). Danh sách được sắp xếp, không lộ thứ tự chữ.
  - Chuẩn hoá (frontend làm y hệt): bỏ dấu (đ → d), chữ thường, bỏ dấu câu, gộp khoảng trắng, bỏ khoảng trắng đầu, giữ khoảng trắng cuối.
  - Frontend băm phần đã gõ (cắt ở 40 ký tự) để báo "đang đúng hướng" hay "kiểm tra lại cách viết": không lộ gì hơn một phép so tiền tố. Không đổi cách chấm.
- **Gợi ý** (`POST /study/hints`, `src/study/hints.ts`):
  - Tối đa 3 lần. Chế độ gõ mở chữ ở vị trí ngẫu nhiên; server nhớ vị trí trong `StudyHint.positions`. `TRANSLATE` mở cả từ kế tiếp.
  - Phiên SRS: từ ở Lv3 trở lên không có gợi ý (`maxHints = 0`, 409 `STUDY_HINT_LIMIT`).
  - Câu trả lời gửi kèm `hintsUsed`; server lấy số lớn hơn giữa số này và số đã đếm.
- **Coin theo câu** (`src/study/coins.ts`):
  - Câu đúng được: trắc nghiệm, nối từ, flashcard 10 xu. Gõ và nghe-gõ 10/8/6/3 xu theo số gợi ý đã dùng (0/1/2/3). Dịch câu 15/12/8/4. PRONUNCIATION 0. Câu sai 0.
  - Thưởng chuỗi đúng: +2 từ câu thứ 3, +5 từ câu thứ 5, +8 từ câu thứ 10. Dịch câu không có thưởng chuỗi.
  - Mỗi từ chỉ tính lần chốt đầu tiên.
  - Server tính coin từ các câu trả lời đã lưu. `POST /study/answers` trả `coins`, `streak`, `sessionCoins` để client hiện.
- **Lưu & Hoàn thành** (`POST /study/sessions/:id/complete`):
  - Đây là lúc duy nhất trả coin. Gọi lại hay gọi đồng thời chỉ trả một lần.
  - `early: true` kết thúc sớm ở mọi chế độ khi đã trả lời ít nhất 1 câu.
  - Mỗi phiên tối đa 5000 xu. Mỗi ngày (theo `timezone`) tối đa `DAILY_COIN_CAP` (env, mặc định 2000), cộng mọi phiên; khi tính thì khoá dòng `User`.
  - Kết quả có `coinsExpected`, `coinsEarned`, `dailyCapReached`.
  - Đánh dấu hoàn thành, ghi sổ và cộng số dư nằm trong cùng một transaction.
- **Sửa chấm** (`PATCH /study/answers/:id {correct}`): chỉ trước khi lưu phiên; lỗi 404 `STUDY_ANSWER_NOT_FOUND`.
- **Phiên học:** lỗi 404 `STUDY_SESSION_NOT_FOUND`; 400 `STUDY_SESSION_MISMATCH` (thẻ ngoài phiên, hoặc sai chế độ); 409 `STUDY_SESSION_COMPLETED`.
- **Bài luyện đặc biệt** (`RHYTHM_TYPE`, `QUICK_CHOICE`, `WORD_BUILD`, `TRANSLATE`, `PRONUNCIATION`): luật ở `src/study/session-rules.ts`.
  - Ba game đầu có điểm: mỗi câu đúng 100 điểm, thưởng nhanh tới 50, thưởng chuỗi tới 50.
  - `PRONUNCIATION` nhận chữ do trình duyệt nghe được, kèm `alternatives`.
- **6 cấp cũ** (`GET /study/levels`, `src/study/levels.ts`): giữ cho client cũ; cấp hiển thị = `srsLevel + 1`.
- **Lịch sử luyện tập:** `GET /study/sessions` trả các phiên đã hoàn thành, mới nhất trước. Số liệu không đổi khi thẻ hay deck bị xoá sau đó.
- **Từ không vào phiên** (`leftOut`): `notDue`, `dailyNewLimit`, `sessionLimit`.
- **Ngữ cảnh** (`Card.context`): chỉ hiện khi prompt là term, không bao giờ ở chế độ gõ.
- `POST /study/answers` trả:
  - `answerId`, `correct`, `coins`, `streak`, `sessionCoins`.
  - `srsLevel`, `previousSrsLevel`, `nextReviewAt`, `isDue`.
  - `expected`, `distance`, `points`.
  - `card`: cả thẻ.
  - Các trường cũ ở trên.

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
| PATCH | `/cards/learned` | Đánh dấu "đã thuộc" hàng loạt `{items: [{cardId, isLearned}]}` (1–500); một phần tử để đảo từng từ |
| POST | `/cards/bulk-delete` | Xoá hàng loạt `{cardIds}` (1–500), tất cả hoặc không: 404 `CARD_NOT_FOUND` / 403 `DECK_FORBIDDEN` |
| GET | `/decks/:id/cards` | Danh sách thẻ |
| POST | `/decks/:id/cards` | Thêm thẻ (một hoặc nhiều) |
| POST | `/decks/:id/cards/import` | Import CSV / dán văn bản "term - definition" |
| GET | `/decks/:id/export` | Xuất CSV |
| PATCH / DELETE | `/cards/:id` | Sửa / xoá thẻ |

**Chi tiết đã hiện thực** (`src/decks/`, `src/cards/`):
- **Quyền:** đọc được deck của mình, deck hệ thống (`source = SYSTEM`) và deck `PUBLIC`/`UNLISTED` của người khác. Chỉ chủ sở hữu sửa/xoá; admin sửa được deck hệ thống. Deck `PRIVATE` của người khác trả 404 `DECK_NOT_FOUND` (không lộ là có tồn tại); deck đọc được nhưng không sửa được trả 403 `DECK_FORBIDDEN`. `isOwner` trong response cho frontend biết có hiện nút sửa không.
- **Biểu tượng:** `icon` là một trong 12 emoji `📚 📖 📝 ✏️ 📕 ⭐ 🎯 💡 🔥 💎 🎓 🌟` hoặc `null` (frontend vẽ quyển sách). Sao chép giữ nguyên. `GET /cards` trả kèm `deckIcon`.
- **Clone:** tạo deck mới `PRIVATE`, `source = USER` của người gọi, copy toàn bộ thẻ theo thứ tự; sửa bản copy không ảnh hưởng bản gốc.
- **Giới hạn:** 5.000 thẻ/deck (422 `DECK_CARD_LIMIT`), 500 thẻ/lần thêm, 2.000 dòng/lần import (422 `IMPORT_TOO_LARGE`), nội dung import ≤ 1 triệu ký tự (body JSON tối đa 4MB).
- **Thêm thẻ** luôn nối vào cuối deck; `Deck.cardCount` cập nhật trong cùng transaction, khoá dòng deck để các request đồng thời không trùng `position` hay vượt giới hạn.
- **Import** nhận JSON `{ content, delimiter?, hasHeader?, dryRun? }` (frontend đọc file rồi gửi text). Hỗ trợ TSV (Quizlet/Excel), CSV có dấu ngoặc kép, dấu `;`, và dòng `term - definition`; tự nhận dạng nếu `delimiter = auto`. Không có header thì cột theo thứ tự `term, definition, phonetic, partOfSpeech, example, exampleTrans, note, context` (`context` thêm sau nên đứng cuối); có header thì nhận cả tên tiếng Anh lẫn tiếng Việt (`từ`, `nghĩa`, `phiên âm`, `ngữ cảnh`, …). Dòng lỗi được bỏ qua và trả về kèm số dòng; `dryRun = true` chỉ trả bản xem trước. CSV hỏng (ngoặc kép không đóng) → 400 `IMPORT_PARSE_ERROR`.
- **Danh sách thẻ** (`GET /decks/:id/cards`) kèm `progress` của **chính người gọi** cho từng thẻ (`state`, `due`, `lastReview`, `reps`, `lapses`), `null` nếu chưa học. Các endpoint thêm/sửa thẻ vẫn trả `CardDto` không có `progress`.
- **Sửa thẻ:** gửi chuỗi rỗng cho trường tuỳ chọn (`phonetic`, `example`, `note`, …) để xoá trường đó.
- **Từ của mọi deck** (`GET /cards`): cùng phạm vi với `GET /stats/overview`, tức deck của mình và deck đọc được đã học ít nhất một thẻ. `deckId` chỉ lọc trong phạm vi đó, nên deck đọc được mà chưa học cho danh sách rỗng; deck không đọc được → 404 `DECK_NOT_FOUND`. `q` tìm trong từ và nghĩa, không phân biệt hoa thường. `status`: `mastered` (như `matureCards`), `unmastered` (còn lại, gồm cả từ chưa học), `due`, `new`. `total` tính sau khi lọc; `counts` tính trên toàn phạm vi, hoặc trong `deckId` nếu có (`q`, `status` không ảnh hưởng). `counts.learned` đếm theo cờ "Đã thuộc" (`LearnedCard`), `counts.mastered` theo cấp SRS 5.
- **Ghi chú** (`note`) là của thẻ, không phải của từng người: ai đọc được deck cũng thấy, và sao chép deck thì chép theo.
- **Xuất CSV:** cột giống import, có dòng tiêu đề và BOM. Ô bắt đầu bằng `=`, `+`, `-`, `@` được thêm `'` ở trước để bảng tính không chạy như công thức; import tự bỏ dấu này.

### Thư mục & Cộng đồng
| Method | Path | Mô tả |
|---|---|---|
| GET / POST | `/folders` | Mọi thư mục của tôi (phẳng, mọi cấp) / tạo thư mục, `parentId` để tạo thư mục con |
| GET | `/folders/tree` | Cây thư mục của tôi kèm deck từng thư mục và deck không thuộc thư mục (ô chọn ở Luyện tập, hộp "Chuyển tới") |
| GET / PATCH / DELETE | `/folders/:id` | Chi tiết kèm thư mục con, breadcrumb, deck / sửa, `parentId` để chuyển / xoá (thư mục con và deck bên trong lên thư mục cha) |
| POST | `/folders/:id/clone` | Sao chép cả cây thư mục và các deck xem được, tất cả thành riêng tư, đặt ở gốc |
| GET | `/community/decks?q=&sort=featured\|newest` | Deck `PUBLIC` của mọi người |
| GET | `/community/folders?q=` | Thư mục `PUBLIC` mà thư mục cha không `PUBLIC` (gốc của nhánh công khai) |
| PUT / DELETE | `/decks/:id/vote` | Bình chọn / bỏ bình chọn |

**Chi tiết đã hiện thực** (`src/folders/`, `src/community/`):
- Mỗi deck nằm trong tối đa một thư mục (`Deck.folderId`), đổi bằng `PATCH /decks/:id`. Chỉ vào được thư mục của chính chủ deck. `folderId` không trả cho người khác.
- **Quyền của thư mục và của deck độc lập nhau.** Người khác mở thư mục được chia sẻ chỉ thấy các deck không `PRIVATE`, nên chia sẻ thư mục không làm lộ deck riêng tư. Muốn đổi luôn các deck bên trong thì `PATCH /folders/:id` với `applyToDecks: true`.
- **Thư mục lồng nhau** (cố ý khác luyentu.com vốn chỉ một cấp): tối đa 5 cấp (gốc = cấp 1), không cho chuyển vào chính nó hay thư mục con cháu. Thư mục con theo quyền của chính nó: người khác chỉ đi xuống qua thư mục con không `PRIVATE`. `deckCount`/`cardCount` của thư mục tính cả cây người gọi xem được, `directDeckCount` chỉ deck nằm thẳng trong. Cây được tính trong bộ nhớ (`src/folders/folder-tree.ts`); tạo/chuyển/xoá khoá dòng `User` của chủ để hai thao tác song song không tạo vòng. `applyToDecks` chỉ áp cho deck nằm thẳng trong thư mục.
- Mỗi người một phiếu cho mỗi deck công khai của người khác (`DeckVote`). "Nổi bật" xếp theo số phiếu rồi tới `publishedAt`, lần gần nhất deck chuyển sang công khai.
- Người khác chỉ thấy `PublicUserDto` (`src/users/public-user.ts`), không bao giờ có email.
- Lỗi: 404 `FOLDER_NOT_FOUND`, 403 `FOLDER_FORBIDDEN`, 422 `FOLDER_LIMIT` (200 thư mục, mọi cấp, tính cả khi sao chép cây), 422 `FOLDER_TOO_DEEP`, 422 `FOLDER_CYCLE`, 400 `DECK_VOTE_OWN`, 400 `DECK_NOT_PUBLIC`.

### Catalog / Lộ trình
| Method | Path | Mô tả |
|---|---|---|
| GET | `/paths?group=&pinned=` | `{groups, items}`: luôn đủ 8 nhóm kèm số lộ trình, và các lộ trình theo bộ lọc kèm tiến độ của người gọi |
| GET | `/paths/:slug` | Chi tiết lộ trình + danh sách deck theo thứ tự, kèm tiến độ từng deck |
| PUT / DELETE | `/paths/:slug/pin` | Ghim / bỏ ghim, gọi lại nhiều lần được (204) |
| GET | `/paths/:slug/leaderboard?limit=` | TOP người học lộ trình (1–100, mặc định 100) theo số thẻ đã thuộc rồi số thẻ đã học; `me` luôn có |

- **Nhóm** là danh sách cố định trong `src/paths/path-groups.ts`: Theo level, THPT, IELTS, IELTS Nâng cao, TOEIC, Người nổi tiếng khuyên dùng, Người đi làm & Chuyên ngành, THCS & Tiểu học. Nhóm chưa có lộ trình vẫn được trả về với `pathCount = 0`.
- **Tiến độ** không lưu riêng mà tính từ `CardProgress`: `progressPercent` = số thẻ đã thuộc (cấp SRS 5, cùng định nghĩa với `/stats`) / tổng số thẻ, làm tròn xuống. Mọi deck đều mở, không có khoá PRO.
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
| POST | `/study/sessions` | Bắt đầu phiên học `{deckId? \| pathId?, pool?, mode, limit? (1–200, mặc định 20), direction?}`, trang Luyện tập `{pool: "PRACTICE", deckIds?, learned?, order?, seed?, after?}` hoặc `{replayOf, wrongOnly?, mode}` → trả câu hỏi đã sinh |
| GET | `/study/sessions?limit=` | Lịch sử luyện tập: các phiên đã hoàn thành (limit 1–50, mặc định 20) |
| POST | `/study/sessions/:id/complete` | Lưu & Hoàn thành `{early?, learned?}`: trả coin một lần |
| POST | `/study/sessions/:id/match-miss` | Nối từ: báo hết giờ, đứt chuỗi đúng |
| POST | `/study/answers` | Gửi câu trả lời `{cardId, mode, sessionId?, rating?, srsLevel?, answer?, hintsUsed?, direction?, durationMs}` → đúng/sai, coin, cấp SRS mới |
| PATCH | `/study/answers/:id` | Sửa chấm `{correct}` trước khi lưu phiên |
| POST | `/study/hints` | Mở thêm gợi ý `{sessionId, cardId, direction?}` |
| GET | `/study/practice/count?deckIds=&learned=` | Số từ sẵn sàng cho trang Luyện tập |
| POST | `/study/srs/sessions` | Phiên ôn SRS `{deckId?, level?, q?, limit?, stepTypes?, direction?}` |
| GET | `/study/srs/counts?deckId=` | Số từ mỗi cấp, đến hạn, Lv0 |
| GET | `/study/srs/words?page=&level=&deckId=&q=&dueOnly=` | Danh sách từ trong SRS (10/trang) |
| PATCH | `/study/srs/level` | Đặt cấp bằng tay `{cardId, level}` |
| GET / PUT | `/study/srs/settings` | Chu kỳ ôn Lv5 `{level5Days: 0\|15\|30\|45\|60}` |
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
- `overview`: `totalCards` (thẻ trong deck của mình, cộng deck đọc được mà mình đã học ít nhất 1 thẻ; cùng phạm vi với `/study/summary`), `studiedCards`, `learningCards`, `matureCards` (cấp SRS 5 — "đã thuộc"), `dueCards`, `totalReviews`, `reviewsToday`, `accuracy30d` (tỉ lệ đúng 30 ngày, `null` nếu chưa ôn), `currentStreak` (chuỗi ngày học liên tiếp tính đến hôm nay, vẫn giữ nếu hôm qua có học), `longestStreak`, `shieldedDays` (ngày được tấm chắn bù trong 14 ngày gần nhất), `studiedToday`.
- `heatmap?from=&to=` (YYYY-MM-DD, mặc định 365 ngày đến hôm nay, tối đa 400 ngày, sai → 400 `STATS_INVALID_RANGE`): chỉ trả các ngày có lượt ôn.
- `forecast?days=` (1–365, mặc định 30): mỗi ngày một phần tử từ hôm nay; thẻ quá hạn cộng vào hôm nay; bỏ qua thẻ thuộc deck riêng tư của người khác.

### Cửa hàng & Xếp hạng
| Method | Path | Mô tả |
|---|---|---|
| GET | `/shop` | Số coin, danh mục kèm `isOwned` và `isEquipped`, tấm chắn đang có hiệu lực |
| POST | `/shop/items/:id/purchase` | Mua bằng coin, trả về như `GET /shop` |
| PUT | `/me/equipment` | Áp dụng / gỡ ảnh đại diện, hình nền, meme khi đúng, meme khi sai, âm khi sai, âm gõ phím; `null` để gỡ |
| GET | `/leaderboard?metric=sessions\|streak\|currentStreak&period=week\|all&limit=` | Bảng xếp hạng |

**Chi tiết đã hiện thực** (`src/shop/`, `src/leaderboard/`, `src/stats/study-calendar.service.ts`):
- **Danh mục** nằm trong `src/shop/catalogue.ts`, không có trong database. Thêm vật phẩm là thêm một dòng và một hình ở frontend. Không đổi hay xoá `id` đã bán. Giá 0 thì ai cũng có sẵn.
- **Mua** nằm trong một transaction và khoá dòng `User`, nên mỗi người chỉ có một lượt mua chạy tại một thời điểm: gửi đồng thời chỉ trừ coin một lần. Ràng buộc duy nhất trên `ShopPurchase` và `CHECK ("coinBalance" >= 0)` là lớp chặn cuối.
- **Tấm chắn chuỗi ngày** có hiệu lực 14 ngày kể từ ngày mua, bù ngày đầu tiên không học trong khoảng đó. Ngày được bù giữ chuỗi nhưng không cộng vào độ dài. Chỉ lưu lượt mua; ngày được bù luôn tính lại từ các ngày đã học theo múi giờ hiện tại của user, nên `/stats/overview`, `/shop` và bảng xếp hạng luôn khớp nhau.
- **Xếp hạng:** `sessions` đếm phiên đã hoàn thành từ 5 câu, tuần bắt đầu 0 giờ thứ Hai theo múi giờ người gọi. `streak` dùng ngày học theo múi giờ của từng người, để khớp với thống kê của chính họ. `currentStreak` là chuỗi đang diễn ra (như `/stats/overview`), bỏ qua `period`. Bằng giá trị thì bằng hạng. `limit` 1–200 (mặc định 50), người gọi luôn có mặt và còn được trả riêng ở `me`.
- **Vật phẩm hiệu ứng** (`CORRECT_MEME`, `WRONG_MEME`, `WRONG_SOUND`, `TYPING_SOUND`): backend chỉ bán và lưu cái đang dùng (`ShopDto.equipment`, `/me`). Hình meme và âm thanh do frontend tự vẽ, tự tổng hợp theo `id`.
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
| POST | `/classes/:id/resources` | Chủ | Đăng tài liệu: đúng một trong `folderId` (thư mục của mình), `deckId` (deck của mình), `pathDeckId` + `pathSlug` |
| DELETE | `/classes/:id/resources/:resourceId` | Chủ | Gỡ tài liệu (thư mục, deck vẫn còn) |
| POST | `/classes/:id/resources/:resourceId/copy` | Thành viên | Sao chép về tài khoản mình, riêng tư, đặt ở gốc |

**Chi tiết đã hiện thực** (`src/classes/`):
- **Quyền:** người ngoài lớp, kể cả người đã rời hay bị xoá và admin của app, nhận 404 `CLASS_NOT_FOUND` ở mọi đường dẫn. Thành viên làm việc của chủ lớp nhận 403 `CLASS_FORBIDDEN`. Thành viên không thấy email, tiến độ của nhau hay mã lớp.
- **Xoá thành viên không tự đổi mã:** người đó còn mã cũ thì vào lại được, muốn chặn hẳn thì đổi mã.
- **Bài giao không cấp quyền đọc deck.** Deck phải là `UNLISTED`, `PUBLIC` hoặc deck hệ thống, và vẫn theo quyền hiện tại của deck: chuyển về riêng tư thì `isAvailable = false` với cả lớp, chỉ chủ deck còn thấy tên. Xoá deck thì bài mất theo.
- **Tiến độ** tính từ `CardProgress`, không lưu riêng, gồm cả từ đã học trước khi giao. `progressPercent` ở đây là số thẻ **đã học** / tổng số thẻ (khác với `/paths`, tính theo thẻ đã thuộc). `completedAt` là lần học đầu tiên của thẻ cuối cùng, lấy từ `ReviewLog`, nên ôn lại sau hạn không làm bài thành trễ. Thêm thẻ vào deck thì bài trở lại chưa xong.
- **Tài liệu** (giống luyentu.com: tài nguyên từ vựng có sẵn của chủ lớp, không phải file hay link): khác bài giao, đăng tài liệu **cấp quyền sao chép** cho thành viên, kể cả deck/thư mục riêng tư. Thành viên chỉ thấy tên và số liệu, không mở xem trực tiếp. Thư mục được sao cả cây (mọi thư mục con, mọi deck). Xoá thư mục/deck gốc thì tài liệu mất theo. `ClassDetailDto.resources`, mới nhất trước.
- **Giới hạn:** 50 người mỗi lớp (gồm chủ), 20 lớp mỗi chủ, 100 bài và 100 tài liệu mỗi lớp; kiểm tra sau khi khoá dòng nên gửi đồng thời không vượt được.
- Lỗi: 404 `CLASS_CODE_INVALID`, `CLASS_MEMBER_NOT_FOUND`, `CLASS_ASSIGNMENT_NOT_FOUND`; 409 `CLASS_FULL`, `CLASS_OWNER_CANNOT_LEAVE`, `CLASS_ALREADY_ASSIGNED`, `CLASS_RESOURCE_EXISTS`; 422 `CLASS_LIMIT`, `CLASS_ASSIGNMENT_LIMIT`, `CLASS_RESOURCE_LIMIT`; 400 `CLASS_ASSIGNMENT_TARGET`, `CLASS_DECK_PRIVATE`, `CLASS_RESOURCE_TARGET`; 404 `CLASS_RESOURCE_NOT_FOUND`.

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
