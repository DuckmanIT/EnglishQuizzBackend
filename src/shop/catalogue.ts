export const SHOP_ITEM_TYPES = [
  'AVATAR',
  'BACKGROUND',
  'STREAK_SHIELD',
  'CORRECT_MEME',
  'WRONG_MEME',
  'WRONG_SOUND',
  'TYPING_SOUND',
] as const;
export type ShopItemType = (typeof SHOP_ITEM_TYPES)[number];

/** The User column that holds the equipped item of each slot. */
export const EQUIPMENT_SLOTS = {
  avatarId: 'AVATAR',
  backgroundId: 'BACKGROUND',
  correctMemeId: 'CORRECT_MEME',
  wrongMemeId: 'WRONG_MEME',
  wrongSoundId: 'WRONG_SOUND',
  typingSoundId: 'TYPING_SOUND',
} as const satisfies Record<string, ShopItemType>;
export type EquipmentSlot = keyof typeof EQUIPMENT_SLOTS;
export const EQUIPMENT_FIELDS = Object.keys(EQUIPMENT_SLOTS) as EquipmentSlot[];

export interface ShopItem {
  id: string;
  type: ShopItemType;
  name: string;
  description: string;
  /** In coins. 0 = everyone owns it. */
  price: number;
}

export const STREAK_SHIELD_ID = 'streak-shield';

// prettier-ignore
const AVATARS: [id: string, price: number, name: string, description: string][] = [
  ['avatar-snail', 0, 'Ốc Chậm Mà Chắc', 'Mỗi ngày một chút, kiểu gì cũng tới.'],
  ['avatar-cloud', 0, 'Mây Ngủ Gật', 'Lim dim vậy thôi, từ nào cũng nghe hết.'],
  ['avatar-cactus', 40, 'Xương Rồng Vui Tính', 'Gai bên ngoài, hài bên trong.'],
  ['avatar-dumpling', 40, 'Bánh Bao Mũm Mĩm', 'Nhân đầy từ vựng, ấm cả bụng.'],
  ['avatar-flashcard', 40, 'Thẻ Từ Lém Lỉnh', 'Lật mặt nào cũng thấy cười.'],
  ['avatar-sprout', 40, 'Mầm Non Hay Cười', 'Tưới mỗi ngày là lớn lên thôi.'],
  ['avatar-teapot', 80, 'Ấm Trà Kể Chuyện', 'Rót một chén, kể một câu chuyện.'],
  ['avatar-kite', 80, 'Diều Giấy Lộng Gió', 'Càng ngược gió càng bay cao.'],
  ['avatar-pencil', 80, 'Bút Chì Cần Mẫn', 'Mòn đầu chứ không mòn chí.'],
  ['avatar-iced-tea', 80, 'Trà Đá Vỉa Hè', 'Mát lạnh, hợp để vừa tán gẫu vừa ôn bài.'],
  ['avatar-gecko', 120, 'Thạch Sùng Tò Mò', 'Bám trần nhà để nghe lén bài học.'],
  ['avatar-buffalo', 120, 'Trâu Con Chăm Chỉ', 'Cày xong ruộng lại cày từ mới.'],
  ['avatar-paper-boat', 120, 'Thuyền Giấy Ra Khơi', 'Nhỏ xíu mà mơ chuyến đi xa.'],
  ['avatar-lantern', 200, 'Đèn Lồng Thức Khuya', 'Thắp sáng những buổi ôn muộn.'],
  ['avatar-leaf-hat', 200, 'Nón Lá Dịu Dàng', 'Che nắng che mưa, che cả cơn lười.'],
  ['avatar-bookworm', 300, 'Mọt Sách Đeo Kính', 'Ăn chữ thay cơm mà vẫn no.'],
  ['avatar-moon', 300, 'Trăng Đội Mũ Len', 'Thức cùng người học khuya.'],
];

// prettier-ignore
const BACKGROUNDS: typeof AVATARS = [
  ['bg-paper', 0, 'Giấy Kẻ Ô', 'Trang vở mới, sẵn sàng để viết.'],
  ['bg-rain', 60, 'Mưa Trên Phố', 'Tiếng mưa nhẹ cho buổi học yên tĩnh.'],
  ['bg-sunset', 60, 'Đồi Chiều Tím', 'Nắng cuối ngày nghỉ chân trên đồi.'],
  ['bg-terraces', 100, 'Ruộng Bậc Thang', 'Lên từng bậc, mùa vàng ở trên.'],
  ['bg-harbour', 100, 'Bến Thuyền Sớm', 'Sương chưa tan, thuyền đã sẵn sàng.'],
  ['bg-bamboo', 100, 'Rừng Tre Xanh', 'Gió qua kẽ lá, đầu óc nhẹ tênh.'],
  ['bg-library', 150, 'Thư Viện Gỗ', 'Mùi gỗ, mùi giấy và một góc ngồi.'],
  ['bg-starry', 150, 'Đêm Đầy Sao', 'Mỗi từ đã thuộc là một ngôi sao.'],
  ['bg-fireflies', 200, 'Đêm Đom Đóm', 'Đốm sáng nhỏ dẫn đường trong vườn.'],
  ['bg-lanterns', 200, 'Đèn Trời Đêm Hội', 'Thả một điều ước lên thật cao.'],
];

// Effects: the frontend draws the memes (its own SVG, several per item) and synthesizes the sounds.
// prettier-ignore
const CORRECT_MEMES: typeof AVATARS = [
  ['meme-correct-thumbs', 150, 'Ngón Cái Thần Tốc', 'Một ngón cái giơ lên mỗi khi bạn trả lời đúng.'],
  ['meme-correct-confetti', 200, 'Pháo Giấy Ăn Mừng', 'Đúng một câu, bung một chùm pháo giấy.'],
  ['meme-correct-cat', 250, 'Mèo Gật Gù', 'Chú mèo gật đầu khen: chuẩn rồi đấy!'],
];

// prettier-ignore
const WRONG_MEMES: typeof AVATARS = [
  ['meme-wrong-oops', 150, 'Úi Giời Ơi', 'Sai một chút thôi, cười cái rồi làm lại.'],
  ['meme-wrong-duck', 200, 'Vịt Bối Rối', 'Chú vịt ngơ ngác cùng bạn sau câu trả lời sai.'],
  ['meme-wrong-sweat', 250, 'Giọt Mồ Hôi Hột', 'Toát mồ hôi, nhưng lần sau sẽ nhớ.'],
];

// prettier-ignore
const WRONG_SOUNDS: typeof AVATARS = [
  ['sound-wrong-boing', 80, 'Lò Xo Boing', 'Một tiếng boing vui tai khi trả lời sai.'],
  ['sound-wrong-trombone', 120, 'Kèn Xìu', 'Tiếng kèn xìu xuống, buồn mà buồn cười.'],
  ['sound-wrong-buzz', 120, 'Còi Bíp Bíp', 'Hai tiếng bíp ngắn báo câu chưa đúng.'],
];

// prettier-ignore
const TYPING_SOUNDS: typeof AVATARS = [
  ['sound-typing-typewriter', 80, 'Máy Đánh Chữ', 'Lạch cạch như gõ máy chữ ngày xưa.'],
  ['sound-typing-bubble', 100, 'Bong Bóng Nước', 'Mỗi phím gõ là một bong bóng vỡ tách.'],
  ['sound-typing-wood', 100, 'Mõ Gỗ', 'Tiếng gõ gỗ nhẹ, đều tay.'],
];

const toItems = (type: ShopItemType, rows: typeof AVATARS): ShopItem[] =>
  rows.map(([id, price, name, description]) => ({
    id,
    type,
    name,
    description,
    price,
  }));

/**
 * Everything the shop sells, in display order. The frontend draws each item by its id and
 * purchases store it, so never rename or remove one. Names and texts are our own.
 */
export const CATALOGUE: readonly ShopItem[] = [
  ...toItems('STREAK_SHIELD', [
    [
      STREAK_SHIELD_ID,
      100,
      'Tấm Chắn Chuỗi Ngày',
      'Trong 14 ngày, tự giữ chuỗi cho ngày đầu tiên bạn lỡ không học.',
    ],
  ]),
  ...toItems('AVATAR', AVATARS),
  ...toItems('BACKGROUND', BACKGROUNDS),
  ...toItems('CORRECT_MEME', CORRECT_MEMES),
  ...toItems('WRONG_MEME', WRONG_MEMES),
  ...toItems('WRONG_SOUND', WRONG_SOUNDS),
  ...toItems('TYPING_SOUND', TYPING_SOUNDS),
];

export const findShopItem = (id: string): ShopItem | undefined =>
  CATALOGUE.find((item) => item.id === id);
