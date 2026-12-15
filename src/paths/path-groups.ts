/** Groups of learning paths, in display order. Ids are stored in LearningPath.groupId: never rename one. */
export const PATH_GROUPS = [
  { id: 'level', title: 'Theo level' },
  { id: 'thpt', title: 'THPT' },
  { id: 'ielts', title: 'IELTS' },
  { id: 'ielts-advanced', title: 'IELTS Nâng cao' },
  { id: 'toeic', title: 'TOEIC' },
  { id: 'celebrity', title: 'Người nổi tiếng khuyên dùng' },
  { id: 'professional', title: 'Người đi làm & Chuyên ngành' },
  { id: 'school', title: 'THCS & Tiểu học' },
] as const;

export const PATH_GROUP_IDS: string[] = PATH_GROUPS.map(({ id }) => id);
