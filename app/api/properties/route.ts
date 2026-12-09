import { prisma } from '../../../utils/db';
import { getSession, unauthorized } from '../../../utils/session';
import { validatePropertyLinks } from '../../../utils/propertyLinks';
import { normalizeViewingStartDate } from '../../../utils/viewingWindow';
import { isCompanyKb, recordKeyBoxHistory } from '../../../utils/keybox';
import { type NextRequest } from 'next/server';

// 公開側に返すフィールド（鍵情報・社内メモは除外）
const PUBLIC_SELECT = {
  id: true,
  name: true,
  address: true,
  salesStatus: true,
  viewingStatus: true,
  // 内見受付開始日（公開画面での日付制御・案内表示に使用）
  viewingStartDate: true,
  isPublished: true,
  notes: true,
  // 公開カードの資料/動画/パノラマ導線（公開用URL）
  documentUrl: true,
  youtubeUrl: true,
  panoramaUrl: true,
  createdAt: true,
  updatedAt: true,
  // 除外: unlockCode, keyBoxNumber, setupLocation, hasKeyBox, hasSlippers, hasSignboard, internalMemo, salesRepEmail, lastUpdatedBy
  // 除外: fullAddress（枝番込み住所。内見承認後に予約照会ページでのみ開示する）
};

// GET: 物件一覧取得
// 管理者: 全物件・全フィールド / 公開: 公開物件のみ・安全なフィールドのみ
export async function GET(request: NextRequest) {
  const session = await getSession();

  try {
    if (session) {
      // 管理者: 全フィールド・全物件
      const properties = await prisma.property.findMany({
        orderBy: { createdAt: 'asc' },
      });
      return Response.json(properties);
    } else {
      // 公開: isPublished=true のみ、安全なフィールドのみ。
      // 仕入決済前（決済前で公開・販売停止）・売却済みは公開一覧に出さない。
      const properties = await prisma.property.findMany({
        where: {
          isPublished: true,
          isAcquisitionPending: false,
          soldAt: null,
          // 後方互換：移行前の旧「仕入決済前」ラベルも公開一覧から除外（反映中の露出防止）
          salesStatus: { not: '仕入決済前' },
        },
        select: PUBLIC_SELECT,
        orderBy: { createdAt: 'asc' },
      });
      return Response.json(properties);
    }
  } catch (error) {
    // 内部情報（スタックトレース）は外部に返さず、サーバーログにのみ残す
    console.error('GET /api/properties failed:', error);
    return Response.json({ error: 'データの取得に失敗しました。' }, { status: 500 });
  }
}

// POST: 物件新規作成（管理者のみ）
export async function POST(request: NextRequest) {
  const session = await getSession();
  if (!session) return unauthorized();

  const body = await request.json();

  // 公開導線URL（詳細資料/動画/360°）の形式検証。空欄は許容。
  const linkError = validatePropertyLinks({
    documentUrl: body.documentUrl ?? '',
    youtubeUrl: body.youtubeUrl ?? '',
    panoramaUrl: body.panoramaUrl ?? '',
  });
  if (linkError) {
    return Response.json({ error: linkError }, { status: 400 });
  }

  const property = await prisma.property.create({
    data: {
      name: body.name,
      address: body.address ?? '',
      fullAddress: body.fullAddress ?? '',
      salesStatus: body.salesStatus ?? '販売中',
      isAcquisitionPending: Boolean(body.isAcquisitionPending),
      viewingStatus: body.viewingStatus ?? '内見可能',
      // 空欄・不正値は NULL（＝日付制限なし）として保存する
      viewingStartDate: normalizeViewingStartDate(body.viewingStartDate) || null,
      isPublished: body.isPublished ?? true,
      hasKeyBox: body.hasKeyBox ?? '',
      keyBoxNumber: body.keyBoxNumber ?? '',
      unlockCode: body.unlockCode ?? '',
      setupLocation: body.setupLocation ?? '',
      hasSlippers: body.hasSlippers ?? '',
      hasSignboard: body.hasSignboard ?? '',
      notes: body.notes ?? '',
      internalMemo: body.internalMemo ?? '',
      salesRepEmail: body.salesRepEmail ?? '',
      documentUrl: body.documentUrl ?? '',
      youtubeUrl: body.youtubeUrl ?? '',
      panoramaUrl: body.panoramaUrl ?? '',
      lastUpdatedBy: session.name,
    },
  });

  // 当社キーボックスが設定された新規物件は「設置」履歴を自動記録
  if (property.hasKeyBox === 'あり' && isCompanyKb(property.keyBoxNumber)) {
    await recordKeyBoxHistory({
      keyBoxNumber: property.keyBoxNumber,
      action: '設置',
      propertyId: property.id,
      propertyName: property.name,
      setupLocation: property.setupLocation,
      unlockCode: property.unlockCode,
      operator: session.name,
    });
  }
  return Response.json(property, { status: 201 });
}
