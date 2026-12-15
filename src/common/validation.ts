import { ValidateIf } from 'class-validator';

/** ISO 639-1/639-3 language code, e.g. "en", "vi", "yue". */
export const LANG_CODE = /^[a-z]{2,3}$/;

/** For @Transform: trims strings, leaves anything else for the validators to reject. */
export const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

/** Like @IsOptional, but an explicit null is rejected: for fields that cannot be cleared. */
export const IsOptionalNotNull = () =>
  ValidateIf((_, value) => value !== undefined);
