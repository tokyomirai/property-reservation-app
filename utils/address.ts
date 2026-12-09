/**
 * 住所の枝番（番地）判定。
 *
 * 公開用の住所（address）は売主への配慮で「丁目」止まりにすることがあり、
 * その場合は枝番込みの住所（fullAddress）を別途入力しないと、
 * 内見を承認しても仲介会社に正確な所在地を案内できず電話問い合わせになる。
 * 入力漏れを管理画面で気付けるようにするための判定。
 */

/** 全角数字・各種ダッシュを半角に寄せる。 */
function normalize(value: string): string {
  return value
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[－ー−‐―]/g, '-')
    .trim();
}

/** 「一丁目」のような漢数字の丁目も判定できるよう算用数字に寄せる。 */
const KANJI_DIGITS: Record<string, string> = {
  一: '1', 二: '2', 三: '3', 四: '4', 五: '5',
  六: '6', 七: '7', 八: '8', 九: '9', 十: '10',
};

/**
 * 住所に枝番（番地）が入っていないと思われるかを返す。
 *
 * 判定方法: 「丁目」があればその後ろに数字があるか、
 * 無ければ市区町村より後ろに数字があるかを見る。
 * あくまで入力漏れに気付くための目安であり、表示や開示の制御には使わない。
 */
export function lacksBranchNumber(address: string): boolean {
  const raw = normalize(address ?? '');
  if (!raw) return true;

  const a = raw.replace(/[一二三四五六七八九十]+(?=丁目)/g, (m) => KANJI_DIGITS[m] ?? m);

  const i = a.indexOf('丁目');
  const tail =
    i >= 0
      ? a.slice(i + 2)
      : a.replace(/^.*?[都道府県]/, '').replace(/^.*?[市区町村郡]/, '');

  return !/[0-9]/.test(tail);
}

/**
 * 内見時に案内する所在地。枝番込みの住所があればそれを使い、無ければ公開用住所で代替する。
 */
export function viewingAddressOf(property: {
  address?: string | null;
  fullAddress?: string | null;
}): string {
  return (property.fullAddress || property.address || '').trim();
}
