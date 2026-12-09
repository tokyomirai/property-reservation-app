import { prisma } from '../../../../utils/db';
import { getSession, unauthorized } from '../../../../utils/session';
import { validatePropertyLinks } from '../../../../utils/propertyLinks';
import { normalizeViewingStartDate } from '../../../../utils/viewingWindow';
import { normalizeKb, isCompanyKb, recordKeyBoxHistory } from '../../../../utils/keybox';
import { type NextRequest } from 'next/server';

// GET: 物件詳細取得（公開・管理者両用）
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const session = await getSession();

  try {
    const property = await prisma.property.findUnique({
      where: { id },
    });

    if (!property) {
      return Response.json({ error: 'Property not found' }, { status: 404 });
    }

    if (session) {
      return Response.json(property);
    } else {
      // 非公開・仕入決済前（決済前で公開販売停止）・売却済み の物件は公開側に出さない
      // （後方互換：移行前の旧「仕入決済前」ラベルも対象）
      if (!property.isPublished || property.isAcquisitionPending || property.soldAt || property.salesStatus === '仕入決済前') {
        return Response.json({ error: 'Property not found or not available' }, { status: 404 });
      }
      // 公開表示時はセキュリティ情報および管理情報を除外
      // fullAddress（枝番込み住所）は内見承認後に予約照会ページでのみ開示するため、ここでは外す。
      const { unlockCode, keyBoxNumber, setupLocation, hasKeyBox, hasSlippers, hasSignboard, internalMemo, salesRepEmail, lastUpdatedBy, fullAddress, ...safeProperty } = property;
      return Response.json(safeProperty);
    }
  } catch (err) {
    return Response.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}

// PUT: 物件更新（管理者のみ）
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await getSession();
  if (!session) return unauthorized();

  const { id } = await params;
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

  // キーボックス使用履歴（設置/変更/解除）の自動記録のため、更新前の値を控える
  const before = await prisma.property.findUnique({
    where: { id },
    select: { keyBoxNumber: true, unlockCode: true, setupLocation: true },
  });

  try {
    const property = await prisma.property.update({
      where: { id },
      data: {
        name: body.name,
        address: body.address,
        fullAddress: body.fullAddress ?? '',
        salesStatus: body.salesStatus,
        isAcquisitionPending: Boolean(body.isAcquisitionPending),
        viewingStatus: body.viewingStatus,
        // 空欄・不正値は NULL（＝日付制限なし）として保存する
        viewingStartDate: normalizeViewingStartDate(body.viewingStartDate) || null,
        isPublished: body.isPublished,
        hasKeyBox: body.hasKeyBox,
        keyBoxNumber: body.keyBoxNumber,
        unlockCode: body.unlockCode,
        setupLocation: body.setupLocation,
        hasSlippers: body.hasSlippers,
        hasSignboard: body.hasSignboard,
        notes: body.notes,
        internalMemo: body.internalMemo,
        salesRepEmail: body.salesRepEmail,
        documentUrl: body.documentUrl,
        youtubeUrl: body.youtubeUrl,
        panoramaUrl: body.panoramaUrl,
        lastUpdatedBy: session.name,
      },
    });

    // キーボックス使用履歴の自動記録（入力は増やさず、物件編集の差分から判定）
    const oldNum = normalizeKb(before?.keyBoxNumber);
    const newNum = normalizeKb(property.keyBoxNumber);
    const op = session.name;
    if (oldNum !== newNum) {
      // 付け替え：旧番号は「解除」、新番号は「設置」
      if (isCompanyKb(oldNum)) {
        await recordKeyBoxHistory({ keyBoxNumber: oldNum, action: '解除', propertyId: id, propertyName: property.name, setupLocation: before?.setupLocation ?? '', unlockCode: before?.unlockCode ?? '', operator: op });
      }
      if (isCompanyKb(newNum)) {
        await recordKeyBoxHistory({ keyBoxNumber: newNum, action: '設置', propertyId: id, propertyName: property.name, setupLocation: property.setupLocation, unlockCode: property.unlockCode, operator: op });
      }
    } else if (isCompanyKb(newNum) && (normalizeKb(before?.unlockCode) !== normalizeKb(property.unlockCode) || (before?.setupLocation ?? '') !== property.setupLocation)) {
      // 同じ番号で解除番号・設置場所が変わった：「変更」
      await recordKeyBoxHistory({ keyBoxNumber: newNum, action: '変更', propertyId: id, propertyName: property.name, setupLocation: property.setupLocation, unlockCode: property.unlockCode, operator: op });
    }

    return Response.json(property);
  } catch {
    return Response.json({ error: 'Property not found' }, { status: 404 });
  }
}

// DELETE: 物件削除（管理者のみ）
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await getSession();
  if (!session) return unauthorized();

  const { id } = await params;

  const exists = await prisma.property.findUnique({ where: { id }, select: { id: true } });
  if (!exists) {
    return Response.json({ error: 'Property not found' }, { status: 404 });
  }

  // 画面の注意書きどおり「物件・内見履歴ごと完全に消去」する。
  // Reservation / InternalBooking は外部キーで物件を参照しており（onDelete 未指定）、
  // 先に消さないと外部キー制約違反で物件を削除できないため、同一トランザクションで消す。
  try {
    await prisma.$transaction([
      prisma.reservation.deleteMany({ where: { propertyId: id } }),
      prisma.internalBooking.deleteMany({ where: { propertyId: id } }),
      prisma.property.delete({ where: { id } }),
    ]);
    return Response.json({ success: true });
  } catch (err) {
    console.error('物件削除に失敗', err);
    return Response.json({ error: 'Failed to delete property' }, { status: 500 });
  }
}
