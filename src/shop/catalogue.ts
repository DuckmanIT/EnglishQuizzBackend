export const SHOP_ITEM_TYPES = [
  'AVATAR',
  'BACKGROUND',
  'STREAK_SHIELD',
] as const;
export type ShopItemType = (typeof SHOP_ITEM_TYPES)[number];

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
];

export const findShopItem = (id: string): ShopItem | undefined =>
  CATALOGUE.find((item) => item.id === id);
