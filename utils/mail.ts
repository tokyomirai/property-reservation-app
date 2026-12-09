// utils/mail.ts
import { Resend } from 'resend';
import { type Reservation } from '@prisma/client';
import {
  COMPANY_NAME,
  COMPANY_PHONE,
  COMPANY_FAX,
  COMPANY_POSTAL,
  COMPANY_ADDRESS,
  COMPANY_URL,
  CANCEL_NOTICE_TITLE,
} from './company';
import { formatTimeRange } from './schedule';

// 内見予約が入った際の通知先（社内）
const NOTIFY_TO = 'info@tokyomf.co.jp';

// ドメイン認証が未完了のときに使われる送信元。
// このアドレスから送るとResendに登録済みのアドレス以外には届かないため、本番では使ってはいけない。
const FROM_FALLBACK = '東京みらい不動産 予約通知 <onboarding@resend.dev>';

// 送信元アドレス。
// - Resendのドメイン認証(DNS)が未完了の間は 'onboarding@resend.dev' を使用（ただし送信先はResend登録アドレスに限定される）
// - tokyomf.co.jp のドメイン認証完了後は RESEND_FROM に 'no-reply@tokyomf.co.jp' 等を設定
const FROM = process.env.RESEND_FROM || FROM_FALLBACK;

/**
 * RESEND_FROM 未設定のまま本番が動いていないかを確認し、該当すればエラーとして記録する。
 *
 * この状態だとResendは送信自体を成功として返すのに、登録済みアドレス以外には届かない。
 * 「送ったのに相手に届いていない」が静かに起き続けるため、ログに必ず残す。
 */
function warnIfFromUnconfigured(label: string): void {
  if (!process.env.RESEND_FROM && process.env.VERCEL) {
    console.error(
      `❌ RESEND_FROM が未設定です。${label}は ${FROM_FALLBACK} から送信され、` +
        'Resendに登録済みのアドレス以外には届きません。Vercelの環境変数を設定してください。'
    );
  }
}

/** メール本文に埋め込む文字列をHTMLエスケープする。 */
function esc(value: string): string {
  return (value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** 予約の時間表記。開始・終了が入っていればそちらを優先する。 */
function timeLabel(reservation: Reservation): string {
  const range = formatTimeRange(reservation.startTime, reservation.endTime);
  return range || reservation.preferredTime || '（未入力）';
}

/** 予約照会ページのURL。 */
function detailUrlOf(reservation: Reservation): string {
  const appUrl =
    process.env.NEXT_PUBLIC_APP_URL || process.env.NEXTAUTH_URL || '';
  return appUrl ? `${appUrl}/broker/reservation/${reservation.id}` : '(予約詳細URL未設定)';
}

/** 「日付 時間帯」の表記。 */
function whenLabel(reservation: Reservation): string {
  return `${reservation.preferredDate} ${timeLabel(reservation)}`;
}

/**
 * 内見時に案内する所在地。枝番込みの住所があればそれを使う。
 * 公開一覧では売主への配慮で枝番を伏せているため、内見が確定したメールが
 * 仲介会社が正確な所在地を知る最初の機会になる。未入力なら公開用の住所で代替する。
 */
function viewingAddressOf(property: ApprovalProperty): string {
  return (property?.fullAddress || property?.address || '').trim();
}

// ───────────────────────────────────────────────
// メール本文の共通パーツ
// 承認・日時変更の2通で同じ文面を使うため関数化している。
// 署名や注意事項を直すときは、ここ1か所だけ直せば両方に反映される。
// ───────────────────────────────────────────────

/** 変更・キャンセルは電話受付のみである旨の案内（開封して最初に目に入る位置に置く）。 */
function cancelNoticeTextLines(): string[] {
  return [
    '╔══════════════════════════════════╗',
    `　【${CANCEL_NOTICE_TITLE}】`,
    '╚══════════════════════════════════╝',
    'ご予約時間の変更またはキャンセルをご希望の場合は、',
    'システムからの変更はできません。',
    `お手数ですが、${COMPANY_NAME}（TEL：${COMPANY_PHONE}）まで`,
    'お電話にてご連絡ください。',
    '━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━',
  ];
}

function cancelNoticeHtml(): string {
  return `<div style="border:3px solid #dc2626;background:#fef2f2;border-radius:10px;padding:16px 18px;margin:0 0 24px;">
    <div style="font-size:15px;font-weight:bold;color:#b91c1c;margin-bottom:8px;">
      【${esc(CANCEL_NOTICE_TITLE)}】
    </div>
    <div style="color:#7f1d1d;font-size:13.5px;">
      ご予約時間の変更またはキャンセルをご希望の場合は、<strong>システムからの変更はできません。</strong><br />
      お手数ですが、<strong>${esc(COMPANY_NAME)}（TEL：<a href="tel:${esc(
        COMPANY_PHONE.replace(/-/g, '')
      )}" style="color:#b91c1c;">${esc(COMPANY_PHONE)}</a>）</strong>までお電話にてご連絡ください。
    </div>
  </div>`;
}

/** 鍵の受け渡し案内。暗証番号そのものはメールに書かず、期間限定のWeb画面へ誘導する。 */
function keyBlockTextOf(hasKeyBox: boolean, detailUrl: string): string {
  return hasKeyBox
    ? [
        '本物件はキーボックスでの鍵受け渡しとなります。',
        'キーボックスの暗証番号・設置場所は、下記の予約詳細ページにてご確認ください。',
        '',
        `　${detailUrl}`,
        '',
        '━━━━━━━━━━━━━━━━━━━━━━━━━━━',
        '　鍵情報は【内見日の前日から当日まで】のみ表示されます。',
        '━━━━━━━━━━━━━━━━━━━━━━━━━━━',
        '※ 内見日の前日になりましたら、上記ページを開いてご確認ください。',
      ].join('\n')
    : '本物件はキーボックスを使用しない鍵受け渡しとなります。担当者より別途ご案内いたします。';
}

function keyBlockHtmlOf(hasKeyBox: boolean, detailUrl: string): string {
  return hasKeyBox
    ? `<p style="margin:0 0 10px;">本物件はキーボックスでの鍵受け渡しとなります。<br />
         キーボックスの暗証番号・設置場所は、下記の予約詳細ページにてご確認ください。</p>
       <p style="margin:0 0 10px;"><a href="${esc(detailUrl)}" style="color:#4f46e5;">${esc(detailUrl)}</a></p>
       <div style="background:#f1f5f9;border:1px solid #cbd5e1;border-radius:6px;padding:10px 12px;font-size:13px;">
         鍵情報は<strong>【内見日の前日から当日まで】</strong>のみ表示されます。<br />
         内見日の前日になりましたら、上記ページを開いてご確認ください。
       </div>`
    : `<p style="margin:0;">本物件はキーボックスを使用しない鍵受け渡しとなります。担当者より別途ご案内いたします。</p>`;
}

/** 現地での注意事項。 */
function cautionTextLines(): string[] {
  return [
    '■ 注意事項',
    '・内見終了後は、必ずキーボックスに鍵を戻し、ダイヤルをランダムに回して施錠を確認してください。',
    '・電気・エアコンをご利用になった場合は、退室時に必ず消灯・停止してください。',
    '・現地備品（スリッパ・売り看板など）は持ち出さないようお願いいたします。',
  ];
}

function cautionHtml(): string {
  return `<ul style="margin:0;padding-left:20px;">
    <li>内見終了後は、必ずキーボックスに鍵を戻し、ダイヤルをランダムに回して施錠を確認してください。</li>
    <li>電気・エアコンをご利用になった場合は、退室時に必ず消灯・停止してください。</li>
    <li>現地備品（スリッパ・売り看板など）は持ち出さないようお願いいたします。</li>
  </ul>`;
}

/** 弊社の連絡先（変更・キャンセルの受付窓口）。 */
function contactTextLines(): string[] {
  return [`会社：${COMPANY_PHONE}`];
}

function contactRowsHtml(): string {
  return `<tr><td style="padding:4px 12px 4px 0;color:#64748b;white-space:nowrap;">会社</td>
         <td style="padding:4px 0;font-weight:bold;color:#0f172a;">${esc(COMPANY_PHONE)}</td></tr>`;
}

/** 署名。 */
function signatureTextLines(): string[] {
  return [
    '--------------------------------------------------',
    COMPANY_NAME,
    '',
    COMPANY_POSTAL,
    COMPANY_ADDRESS,
    `TEL：${COMPANY_PHONE}`,
    `FAX：${COMPANY_FAX}`,
    `HP：${COMPANY_URL}`,
    '--------------------------------------------------',
  ];
}

function signatureHtml(): string {
  return `<div style="margin-top:24px;padding-top:16px;border-top:1px solid #e2e8f0;color:#475569;font-size:13px;">
    <strong style="color:#0f172a;">${esc(COMPANY_NAME)}</strong><br />
    ${esc(COMPANY_POSTAL)} ${esc(COMPANY_ADDRESS)}<br />
    TEL：${esc(COMPANY_PHONE)}　FAX：${esc(COMPANY_FAX)}<br />
    HP：<a href="${esc(COMPANY_URL)}" style="color:#4f46e5;">${esc(COMPANY_URL)}</a>
  </div>`;
}

/** 見出し（HTML）。 */
function h3(label: string): string {
  return `<h3 style="font-size:14px;margin:24px 0 8px;padding-bottom:6px;border-bottom:2px solid #e2e8f0;">${label}</h3>`;
}

/** 内見概要の表の1行（HTML）。 */
function row(label: string, value: string): string {
  return `<tr><td style="padding:4px 12px 4px 0;color:#64748b;white-space:nowrap;">${label}</td>
        <td style="padding:4px 0;font-weight:bold;color:#0f172a;">${esc(value)}</td></tr>`;
}

/**
 * 申込者（仲介担当者）へメールを送信する共通処理。
 * 送信失敗が予約の更新処理自体を止めないよう、例外はここで握りつぶす。
 */
async function sendToApplicant(
  reservation: Reservation,
  mail: { subject: string; text: string; html?: string },
  label: string
): Promise<void> {
  const apiKey = process.env.RESEND_API_KEY;

  const to = (reservation.email ?? '').trim();
  if (!to) {
    console.warn(`⚠️ 申込者メールアドレスが空のため${label}をスキップ:`, reservation.id);
    return;
  }

  if (!apiKey) {
    console.warn(`⚠️ RESEND_API_KEY 未設定のため${label}をスキップ（モック出力）:`, {
      to,
      subject: mail.subject,
      reservationId: reservation.id,
    });
    return;
  }

  warnIfFromUnconfigured(label);

  const resend = new Resend(apiKey);

  try {
    const { data, error } = await resend.emails.send({
      from: FROM,
      to,
      replyTo: NOTIFY_TO, // 返信すると社内(info@)へ届く
      subject: mail.subject,
      text: mail.text,
      html: mail.html,
    });

    if (error) {
      console.error(`❌ ${label}送信エラー(Resend):`, error);
      return;
    }
    console.log(`✅ ${label}送信成功 (id: ${data?.id}) → ${to}`);
  } catch (err) {
    console.error(`❌ ${label}送信で例外:`, err);
  }
}

/**
 * 内見予約が入ったことを社内（info@）と物件担当営業へ通知する。
 * @param reservation 作成された予約
 * @param salesRepEmail 物件に登録された担当営業メール（未登録なら空文字/undefined）
 */
export async function sendReservationEmail(
  reservation: Reservation,
  salesRepEmail?: string | null
) {
  const apiKey = process.env.RESEND_API_KEY;

  // 宛先: info@ ＋ 担当営業（空・重複は除外）
  const recipients = Array.from(
    new Set(
      [NOTIFY_TO, salesRepEmail]
        .map((e) => (e ?? '').trim())
        .filter((e) => e !== '')
    )
  );

  if (!apiKey) {
    // APIキー未設定時は送信せずモック出力（ローカル開発・未設定環境向け）
    console.warn('⚠️ RESEND_API_KEY 未設定のため予約通知メールをスキップ（モック出力）:', {
      to: recipients,
      subject: `【内見予約】${reservation.propertyName} / ${reservation.companyName}`,
      reservationId: reservation.id,
    });
    return;
  }

  warnIfFromUnconfigured('予約通知メール');

  const resend = new Resend(apiKey);

  const appUrl =
    process.env.NEXT_PUBLIC_APP_URL || process.env.NEXTAUTH_URL || '';
  const adminUrl = appUrl ? `${appUrl}/admin` : '(管理画面URL未設定)';

  const subject = `【内見予約】${reservation.propertyName} / ${reservation.companyName}`;

  const text = [
    '内見予約の申込みが入りました。管理画面よりご確認・ご承認ください。',
    '',
    '─────────────────────',
    `■ 物件名        : ${reservation.propertyName}`,
    `■ 仲介業者名    : ${reservation.companyName}`,
    `■ ご担当者名    : ${reservation.agentName} 様`,
    `■ 会社電話番号  : ${reservation.phone || '（未入力）'}`,
    `■ 担当者携帯番号: ${reservation.mobilePhone || '（未入力）'}`,
    `■ メールアドレス: ${reservation.email}`,
    `■ 名刺          : ${reservation.cardFileName ? `${reservation.cardFileName}（管理画面から確認できます）` : '（添付なし）'}`,
    `■ 内見希望日    : ${reservation.preferredDate || '（未入力）'}`,
    `■ 内見希望時間  : ${timeLabel(reservation)}`,
    `■ その他連絡事項: ${reservation.notes || '（なし）'}`,
    '─────────────────────',
    '',
    `▼ 承認はこちら（社内管理画面）`,
    adminUrl,
    '',
    '※ 本メールは内見予約フォームからの自動送信です。',
    '　 このメールに返信すると、申込者（仲介担当者）へ直接返信されます。',
    '─────────────────────',
    '物件確認・内見受付・現況管理システム',
  ].join('\n');

  try {
    const { data, error } = await resend.emails.send({
      from: FROM,
      to: recipients,
      replyTo: reservation.email, // 返信すると申込者へ届く
      subject,
      text,
    });

    if (error) {
      console.error('❌ 予約通知メール送信エラー(Resend):', error);
      return;
    }
    console.log(`✅ 予約通知メール送信成功 (id: ${data?.id}) → ${recipients.join(', ')}`);
  } catch (err) {
    // メール送信失敗が予約自体を失敗させないよう、ここで握りつぶす
    console.error('❌ 予約通知メール送信で例外:', err);
  }
}

// 承認・日時変更時に付与される物件情報（鍵情報＋所在地）
type ApprovalProperty = {
  hasKeyBox: string;
  keyBoxNumber: string;
  unlockCode: string;
  setupLocation: string;
  // 公開用の住所（枝番を伏せている場合がある）
  address?: string;
  // 枝番込みの正確な住所。未入力なら address を案内する。
  fullAddress?: string;
} | null | undefined;

/**
 * 承認メールの件名・本文（テキスト／HTML）を組み立てる。
 * 送信処理から切り離すことで、送信せずに内容を確認できるようにしている。
 * @param reservation 承認された予約
 * @param property 物件の鍵情報（キーボックス番号・解除番号・設置場所）と所在地
 */
export function buildApprovalEmail(
  reservation: Reservation,
  property: ApprovalProperty
): { subject: string; text: string; html: string } {
  const detailUrl = detailUrlOf(reservation);

  const subject = '【内見確定】内見のご案内と鍵情報のお知らせ（東京みらい不動産）';
  const when = whenLabel(reservation);

  // セキュリティ保護のため、鍵情報（解除番号等）はメール本文には記載しない。
  // メールは永久に受信箱へ残り、転送も容易なため、鍵情報は期間限定のWeb画面でのみ開示する。
  const hasKeyBox = property?.hasKeyBox === 'あり';
  const viewingAddress = viewingAddressOf(property);

  const text = [
    ...cancelNoticeTextLines(),
    '',
    `${reservation.companyName}`,
    `${reservation.agentName} 様`,
    '',
    'いつも大変お世話になっております。',
    '東京みらい不動産でございます。',
    '',
    'お申込みいただきました下記物件の内見希望につきまして、以下の通りご案内を確定いたしました。',
    '',
    '■ 内見概要',
    `【物件名】 ${reservation.propertyName}`,
    ...(viewingAddress ? [`【所在地】 ${viewingAddress}`] : []),
    `【日時】 ${when}`,
    `【予約詳細照会URL】 ${detailUrl}`,
    '',
    '■ お問い合わせ先',
    ...contactTextLines(),
    '',
    '■ 鍵の受け渡しについて',
    keyBlockTextOf(hasKeyBox, detailUrl),
    '',
    ...cautionTextLines(),
    '',
    'よろしくお願い申し上げます。',
    '',
    ...signatureTextLines(),
  ].join('\n');

  // ① 変更・キャンセルの案内は、開封して最初に目に入るよう本文最上部に枠付きで配置する
  const html = `<div style="font-family:'Hiragino Sans','Yu Gothic',sans-serif;color:#1e293b;font-size:14px;line-height:1.8;max-width:640px;">

  ${cancelNoticeHtml()}

  <p style="margin:0 0 4px;">${esc(reservation.companyName)}</p>
  <p style="margin:0 0 16px;">${esc(reservation.agentName)} 様</p>

  <p style="margin:0 0 16px;">
    いつも大変お世話になっております。<br />
    東京みらい不動産でございます。<br /><br />
    お申込みいただきました下記物件の内見希望につきまして、以下の通りご案内を確定いたしました。
  </p>

  ${h3('■ 内見概要')}
  <table style="border-collapse:collapse;font-size:14px;">
    ${row('物件名', reservation.propertyName)}
    ${viewingAddress ? row('所在地', viewingAddress) : ''}
    ${row('日時', when)}
    <tr><td style="padding:4px 12px 4px 0;color:#64748b;white-space:nowrap;">予約詳細</td>
        <td style="padding:4px 0;"><a href="${esc(detailUrl)}" style="color:#4f46e5;">${esc(detailUrl)}</a></td></tr>
  </table>

  ${h3('■ お問い合わせ先')}
  <table style="border-collapse:collapse;font-size:14px;">${contactRowsHtml()}</table>

  ${h3('■ 鍵の受け渡しについて')}
  ${keyBlockHtmlOf(hasKeyBox, detailUrl)}

  ${h3('■ 注意事項')}
  ${cautionHtml()}

  <p style="margin:24px 0 0;">よろしくお願い申し上げます。</p>

  ${signatureHtml()}
</div>`;

  return { subject, text, html };
}

/**
 * 内見予約が「承認済」になった際に、申込者（仲介担当者）へ
 * 内見確定・鍵情報のメールを送信する。
 */
export async function sendApprovalEmail(reservation: Reservation, property: ApprovalProperty) {
  await sendToApplicant(reservation, buildApprovalEmail(reservation, property), '承認メール');
}

/** 日時変更前の内見日時。 */
export type PreviousSlot = {
  preferredDate: string;
  startTime: string;
  endTime: string;
  preferredTime?: string;
};

/** 変更前の日時表記。 */
function previousWhenLabel(before: PreviousSlot): string {
  const range = formatTimeRange(before.startTime, before.endTime);
  return `${before.preferredDate} ${range || before.preferredTime || '（未入力）'}`;
}

/**
 * 日時変更メールの件名・本文を組み立てる。
 *
 * 日時の変更は弊社側の操作で起きるため、相手は予約照会ページを自分で開かない限り気付けない。
 * 通知しないと変更前の時間に現地へ行ってしまうため、変更前・変更後を並べて明示する。
 * 承認メールが届く前に日時変更される場合もあるので、所在地・鍵の受け渡しまで含めて
 * この1通で内見に行ける内容にしている。
 */
export function buildRescheduleEmail(
  reservation: Reservation,
  property: ApprovalProperty,
  before: PreviousSlot
): { subject: string; text: string; html: string } {
  const detailUrl = detailUrlOf(reservation);

  const subject = '【内見日時の変更】内見日時を変更いたしました（東京みらい不動産）';
  const when = whenLabel(reservation);
  const previousWhen = previousWhenLabel(before);

  const hasKeyBox = property?.hasKeyBox === 'あり';
  const viewingAddress = viewingAddressOf(property);

  const text = [
    ...cancelNoticeTextLines(),
    '',
    `${reservation.companyName}`,
    `${reservation.agentName} 様`,
    '',
    'いつも大変お世話になっております。',
    '東京みらい不動産でございます。',
    '',
    'ご予約いただいておりました内見につきまして、都合により日時を変更させていただきました。',
    'ご迷惑をおかけいたし、誠に申し訳ございません。',
    '',
    '■ 内見日時の変更',
    `【変更前】 ${previousWhen}`,
    `【変更後】 ${when}　★こちらが確定した日時です`,
    '',
    '※ 変更後の日時でご都合が合わない場合は、お手数ですが下記までお電話にてご連絡ください。',
    '',
    '■ 内見概要',
    `【物件名】 ${reservation.propertyName}`,
    ...(viewingAddress ? [`【所在地】 ${viewingAddress}`] : []),
    `【予約詳細照会URL】 ${detailUrl}`,
    '',
    '■ お問い合わせ先',
    ...contactTextLines(),
    '',
    '■ 鍵の受け渡しについて',
    keyBlockTextOf(hasKeyBox, detailUrl),
    '',
    ...cautionTextLines(),
    '',
    'よろしくお願い申し上げます。',
    '',
    ...signatureTextLines(),
  ].join('\n');

  const html = `<div style="font-family:'Hiragino Sans','Yu Gothic',sans-serif;color:#1e293b;font-size:14px;line-height:1.8;max-width:640px;">

  ${cancelNoticeHtml()}

  <p style="margin:0 0 4px;">${esc(reservation.companyName)}</p>
  <p style="margin:0 0 16px;">${esc(reservation.agentName)} 様</p>

  <p style="margin:0 0 16px;">
    いつも大変お世話になっております。<br />
    東京みらい不動産でございます。<br /><br />
    ご予約いただいておりました内見につきまして、都合により日時を変更させていただきました。<br />
    ご迷惑をおかけいたし、誠に申し訳ございません。
  </p>

  ${h3('■ 内見日時の変更')}
  <table style="border-collapse:collapse;font-size:14px;">
    <tr><td style="padding:4px 12px 4px 0;color:#64748b;white-space:nowrap;">変更前</td>
        <td style="padding:4px 0;color:#94a3b8;text-decoration:line-through;">${esc(previousWhen)}</td></tr>
    <tr><td style="padding:4px 12px 4px 0;color:#64748b;white-space:nowrap;">変更後</td>
        <td style="padding:4px 0;"><strong style="color:#b91c1c;font-size:16px;">${esc(when)}</strong></td></tr>
  </table>
  <div style="background:#fffbeb;border:1px solid #fcd34d;border-radius:6px;padding:10px 12px;font-size:13px;margin-top:12px;">
    変更後の日時でご都合が合わない場合は、お手数ですが
    <strong>${esc(COMPANY_NAME)}（TEL：<a href="tel:${esc(
      COMPANY_PHONE.replace(/-/g, '')
    )}" style="color:#b45309;">${esc(COMPANY_PHONE)}</a>）</strong>までお電話にてご連絡ください。
  </div>

  ${h3('■ 内見概要')}
  <table style="border-collapse:collapse;font-size:14px;">
    ${row('物件名', reservation.propertyName)}
    ${viewingAddress ? row('所在地', viewingAddress) : ''}
    <tr><td style="padding:4px 12px 4px 0;color:#64748b;white-space:nowrap;">予約詳細</td>
        <td style="padding:4px 0;"><a href="${esc(detailUrl)}" style="color:#4f46e5;">${esc(detailUrl)}</a></td></tr>
  </table>

  ${h3('■ お問い合わせ先')}
  <table style="border-collapse:collapse;font-size:14px;">${contactRowsHtml()}</table>

  ${h3('■ 鍵の受け渡しについて')}
  ${keyBlockHtmlOf(hasKeyBox, detailUrl)}

  ${h3('■ 注意事項')}
  ${cautionHtml()}

  <p style="margin:24px 0 0;">よろしくお願い申し上げます。</p>

  ${signatureHtml()}
</div>`;

  return { subject, text, html };
}

/** 内見日時を変更した際に、申込者（仲介担当者）へ変更後の日時を通知する。 */
export async function sendRescheduleEmail(
  reservation: Reservation,
  property: ApprovalProperty,
  before: PreviousSlot
) {
  await sendToApplicant(
    reservation,
    buildRescheduleEmail(reservation, property, before),
    '日時変更メール'
  );
}

/**
 * 却下メールの件名・本文を組み立てる。
 *
 * 予約照会ページにも却下の案内はあるが、相手がページを開かないと伝わらない。
 * 所在地・鍵情報は内見が成立しないため一切載せない。
 * 別日程なら案内できる場合があるため、電話での相談につなげる文面にしている。
 */
export function buildRejectionEmail(
  reservation: Reservation
): { subject: string; text: string; html: string } {
  const subject = '【内見のご希望について】ご希望日程でのご案内が難しい状況です（東京みらい不動産）';
  const when = whenLabel(reservation);

  // 却下時は変更・キャンセルの案内（確定した予約が前提の文面）は載せない。
  const text = [
    `${reservation.companyName}`,
    `${reservation.agentName} 様`,
    '',
    'いつも大変お世話になっております。',
    '東京みらい不動産でございます。',
    '',
    'お申込みいただきました下記物件の内見希望につきまして、',
    '誠に申し訳ございませんが、ご希望の日程でのご案内が難しい状況です。',
    '',
    '■ お申込み内容',
    `【物件名】 ${reservation.propertyName}`,
    `【ご希望日時】 ${when}`,
    '',
    '別の日程であればご案内できる場合がございますので、',
    'お手数ですが下記までお電話にてご相談くださいますようお願いいたします。',
    '',
    '■ お問い合わせ先',
    ...contactTextLines(),
    '',
    'ご期待に沿えず恐縮ですが、何卒ご理解のほどお願い申し上げます。',
    '',
    ...signatureTextLines(),
  ].join('\n');

  const html = `<div style="font-family:'Hiragino Sans','Yu Gothic',sans-serif;color:#1e293b;font-size:14px;line-height:1.8;max-width:640px;">

  <p style="margin:0 0 4px;">${esc(reservation.companyName)}</p>
  <p style="margin:0 0 16px;">${esc(reservation.agentName)} 様</p>

  <p style="margin:0 0 16px;">
    いつも大変お世話になっております。<br />
    東京みらい不動産でございます。<br /><br />
    お申込みいただきました下記物件の内見希望につきまして、<br />
    誠に申し訳ございませんが、<strong>ご希望の日程でのご案内が難しい状況です。</strong>
  </p>

  ${h3('■ お申込み内容')}
  <table style="border-collapse:collapse;font-size:14px;">
    ${row('物件名', reservation.propertyName)}
    ${row('ご希望日時', when)}
  </table>

  <div style="background:#f1f5f9;border:1px solid #cbd5e1;border-radius:6px;padding:12px 14px;font-size:13.5px;margin-top:16px;">
    別の日程であればご案内できる場合がございます。<br />
    お手数ですが<strong>${esc(COMPANY_NAME)}（TEL：<a href="tel:${esc(
      COMPANY_PHONE.replace(/-/g, '')
    )}" style="color:#4f46e5;">${esc(COMPANY_PHONE)}</a>）</strong>までお電話にてご相談くださいますようお願いいたします。
  </div>

  <p style="margin:24px 0 0;">ご期待に沿えず恐縮ですが、何卒ご理解のほどお願い申し上げます。</p>

  ${signatureHtml()}
</div>`;

  return { subject, text, html };
}

/** 内見予約を却下した際に、申込者（仲介担当者）へ通知する。 */
export async function sendRejectionEmail(reservation: Reservation) {
  await sendToApplicant(reservation, buildRejectionEmail(reservation), '却下メール');
}
