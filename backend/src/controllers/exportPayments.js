const Model = require('../models/exportPayments');
const db = require('../config/database');
const logger = require('../config/logger');
const { toBinaryUUID } = require('../helpers/uuid');
const { validateUuid, sendUuidError } = require('../helpers/idParams');
const { recordAuditLog } = require('../helpers/auditLog');
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const { getExportPaymentConfig, findPlan, DEFAULT_PLAN } = require('../config/exportPayment');
const { ExportPaymentSettings } = require('../models/exportPaymentSettings');
const { queuePushNotification } = require('./notificationController');
const { Notification, NotificationType } = require('../models/notificationModels');
const { queueEmail, getExportPaymentSubmittedEmailContent } = require('../services/emailService');
const { isValidUpiTxnId } = require('../helpers/upiTxnId');

const MAX_REMARKS_LENGTH = 500;

const toISOStringOrNull = (value) => {
    if (!value) return null;
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
};

const normalizeTxnId = (value) => String(value ?? '').replace(/\s+/g, '').trim();

const formatPayment = (p) => p && ({
    id: p.id,
    userId: p.userId,
    userName: p.userName,
    userEmail: p.userEmail,
    userMobile: p.userMobile,
    amount: p.amount,
    plan: p.plan,
    upiTxnId: p.upiTxnId,
    exportsAllowed: p.exportsAllowed,
    exportsUsed: p.exportsUsed,
    status: p.status,
    adminRemarks: p.adminRemarks || '',
    reviewedBy: p.reviewedBy,
    reviewedByName: p.reviewedByName,
    reviewedAt: toISOStringOrNull(p.reviewedAt),
    createdAt: toISOStringOrNull(p.createdAt),
    updatedAt: toISOStringOrNull(p.updatedAt),
});

const fail = (res, code, message) =>
    res.status(code).json({ responseType: 'F', responseValue: { message } });

/**
 * Export access for a user. The user picks a plan when paying: single (1
 * export, ₹19), pack5 (5 exports, ₹49) or lifetime (unlimited, ₹499). The app
 * calls POST /consume once per export, right before sharing the generated PDF.
 *
 * status: approved (can export) | pending | rejected | exhausted (all used) | none
 */
async function buildStatus(userId, req) {
    const config = await getExportPaymentConfig(req);
    const [lifetime, remaining, allowance, history] = await Promise.all([
        Model.hasLifetime(userId),
        Model.remainingExports(userId),
        Model.latestApprovedAllowance(userId),
        Model.listForUser(userId, 5),
    ]);
    const latest = history[0] || null;
    const canExport = lifetime || remaining > 0;
    let status = 'none';
    if (canExport) status = 'approved';
    else if (latest?.status === 'approved') status = 'exhausted';
    else if (latest) status = latest.status;
    // Exports granted by the last approved pack, for "{left} of {total}" copy.
    const totalExports = allowance ?? config.exportsPerPayment;

    return {
        status,
        canExport,
        lifetime,
        remainingExports: remaining,
        exportsPerPayment: totalExports,
        latest: formatPayment(latest),
        payment: {
            configured: config.configured,
            upiId: config.upiId,
            payeeName: config.payeeName,
            plans: config.plans,
            defaultPlan: DEFAULT_PLAN,
            // Legacy single-price fields for older app versions (the default plan).
            amount: config.amount,
            currency: config.currency,
            upiUri: config.upiUri,
            qrImageUrl: config.qrImageUrl,
            exportsPerPayment: config.exportsPerPayment,
        },
    };
}

const planExportsLabel = (plan) => (plan.exports == null
    ? 'unlimited times (lifetime)'
    : `${plan.exports} time${plan.exports === 1 ? '' : 's'}`);

// UPI VPA: handle@provider (e.g. name@okaxis, 9876543210@ybl).
const UPI_ID_PATTERN = /^[a-zA-Z0-9._-]{2,256}@[a-zA-Z][a-zA-Z0-9.-]{1,64}$/;
const MAX_QR_BYTES = 2 * 1024 * 1024;
const QR_MIME_EXT = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp' };

// Same folder app.js serves at /uploads.
const UPLOAD_ROOT = process.env.UPLOAD_DIR
    ? path.resolve(process.env.UPLOAD_DIR)
    : path.resolve(__dirname, '../../uploads');
const QR_SUBDIR = 'export-payment';

const qrUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_QR_BYTES, files: 1 },
    fileFilter: (req, file, cb) => {
        if (QR_MIME_EXT[file.mimetype]) return cb(null, true);
        return cb(new Error('Upload a PNG, JPG or WEBP image.'));
    },
}).single('file');

/** Check real image bytes, not just the client-sent mimetype. */
function detectImageExt(buf) {
    if (!buf || buf.length < 12) return null;
    if (buf[0] === 0x89 && buf.toString('ascii', 1, 4) === 'PNG') return '.png';
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return '.jpg';
    if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return '.webp';
    return null;
}

function removeStoredQr(relativePath) {
    if (!relativePath || !relativePath.startsWith(`uploads/${QR_SUBDIR}/`)) return;
    const filePath = path.join(UPLOAD_ROOT, relativePath.slice('uploads/'.length));
    fs.promises.unlink(filePath).catch(() => {});
}

async function settingsResponse(req) {
    const config = await getExportPaymentConfig(req);
    return {
        upiId: config.upiId,
        payeeName: config.payeeName,
        plans: config.plans,
        qrImageUrl: config.qrImageUrl,
        upiUri: config.upiUri,
        configured: config.configured,
        enabled: config.enabled,
        updatedAt: toISOStringOrNull(config.updatedAt),
        updatedByName: config.updatedByName,
    };
}

const adminIdOf = (req) => req.admin?.userId ?? req.user?.userId ?? null;

async function notifyUser(userId, title, body) {
    try {
        await Notification.create({ userId, title, body, type: NotificationType.GENERAL });
        const [rows] = await db.query(
            `SELECT fcm_token FROM user_devices
             WHERE user_id = ? AND is_active = 1 AND (is_deleted = 0 OR is_deleted IS NULL)`,
            [toBinaryUUID(userId)]
        );
        (rows || []).map((r) => r.fcm_token).filter(Boolean).forEach((token) => {
            queuePushNotification({ userId, title, body, token, type: NotificationType.GENERAL, skipDbSave: true });
        });
    } catch (error) {
        logger.error('Export payment notification failed:', error);
    }
}

exports.controller = {
    /** GET /export-payments/status — current user's export access + payee details. */
    status: async (req, res) => {
        try {
            const userId = req.user?.userId;
            const idCheck = validateUuid(userId, 'userId');
            if (!idCheck.ok) return sendUuidError(res, idCheck.message);
            return res.status(200).json({ responseType: 'S', responseValue: await buildStatus(userId, req) });
        } catch (error) {
            logger.error('Export payment status failed:', error);
            return fail(res, 500, 'Unable to load payment status. Please try again later.');
        }
    },

    /** POST /export-payments/consume — uses one paid export; call right before sharing a PDF. */
    consume: async (req, res) => {
        try {
            const userId = req.user?.userId;
            const idCheck = validateUuid(userId, 'userId');
            if (!idCheck.ok) return sendUuidError(res, idCheck.message);

            if (await Model.hasLifetime(userId)) {
                const status = await buildStatus(userId, req);
                recordAuditLog({
                    userId,
                    action: 'EXPORT_PDF_USE',
                    entityType: 'export_payment',
                    summary: 'Used a PDF export (lifetime plan)',
                    metadata: { lifetime: true },
                    req,
                });
                return res.status(200).json({ responseType: 'S', responseValue: status });
            }

            if (!(await Model.consumeExport(userId))) {
                return fail(res, 409, 'No PDF exports left. Pay again to export.');
            }
            const status = await buildStatus(userId, req);
            recordAuditLog({
                userId,
                action: 'EXPORT_PDF_USE',
                entityType: 'export_payment',
                summary: `Used a paid PDF export (${status.remainingExports} left)`,
                metadata: { remaining: status.remainingExports },
                req,
            });
            return res.status(200).json({ responseType: 'S', responseValue: status });
        } catch (error) {
            logger.error('Export consume failed:', error);
            return fail(res, 500, 'Unable to start the export. Please try again.');
        }
    },

    /** POST /export-payments/submit { upiTxnId, plan: single|pack5|lifetime } */
    submit: async (req, res) => {
        try {
            const userId = req.user?.userId;
            const idCheck = validateUuid(userId, 'userId');
            if (!idCheck.ok) return sendUuidError(res, idCheck.message);

            const upiTxnId = normalizeTxnId(req.body?.upiTxnId);
            if (!isValidUpiTxnId(upiTxnId)) {
                return fail(
                    res,
                    400,
                    'Enter a valid 12-digit UPI reference number (UTR); it cannot be the same digit repeated.'
                );
            }

            const planId = req.body?.plan == null || req.body.plan === ''
                ? DEFAULT_PLAN
                : String(req.body.plan).trim().toLowerCase();
            const plan = findPlan(planId);
            if (!plan) return fail(res, 400, 'Choose a valid export plan.');

            const config = await getExportPaymentConfig(req);
            if (!config.configured) {
                return fail(res, 503, 'Payments are not available right now. Please try again later.');
            }

            if (await Model.hasLifetime(userId)) {
                return fail(res, 409, 'You already have lifetime PDF export.');
            }

            const remaining = await Model.remainingExports(userId);
            if (remaining > 0) {
                return fail(res, 409, `You still have ${remaining} PDF export${remaining === 1 ? '' : 's'} left.`);
            }

            const history = await Model.listForUser(userId, 1);
            if (history[0]?.status === 'pending') {
                return fail(res, 409, 'Your payment is already under review.');
            }

            if (await Model.findByTxnId(upiTxnId)) {
                return fail(res, 409, 'This transaction ID has already been used.');
            }

            const submitter = await Model.getSubmitter(userId);

            let created;
            try {
                created = await Model.create({ userId, upiTxnId, amount: plan.amount, plan: plan.id });
            } catch (error) {
                if (error?.code === 'ER_DUP_ENTRY') {
                    return fail(res, 409, 'This transaction ID has already been used.');
                }
                throw error;
            }

            recordAuditLog({
                userId,
                action: 'EXPORT_PAYMENT_SUBMIT',
                entityType: 'export_payment',
                entityId: created.insertId,
                summary: `Submitted UPI payment for PDF export (${plan.id})`,
                metadata: { amount: plan.amount, plan: plan.id },
                req,
            });

            try {
                queueEmail({
                    to: 'agprakash406@gmail.com',
                    subject: 'New export payment submitted for review',
                    html: getExportPaymentSubmittedEmailContent({
                        userId,
                        userName: submitter?.userName,
                        userEmail: submitter?.userEmail,
                        userMobile: submitter?.userMobile,
                        amount: plan.amount,
                        plan: plan.id,
                        upiTxnId,
                    }),
                }, `export-payment:${created.insertId}`);
            } catch (notificationError) {
                logger.error('Failed to queue export payment admin email:', notificationError);
            }

            return res.status(200).json({ responseType: 'S', responseValue: await buildStatus(userId, req) });
        } catch (error) {
            logger.error('Export payment submit failed:', error);
            return fail(res, 500, 'Unable to submit payment. Please try again later.');
        }
    },

    /** GET /export-payments/admin/list?status=&search=&page=&limit= */
    adminList: async (req, res) => {
        try {
            const status = req.query.status ? String(req.query.status).toLowerCase() : null;
            if (status && !Model.STATUSES.includes(status)) return fail(res, 400, 'Invalid status.');
            const search = req.query.search ? String(req.query.search).trim().slice(0, 100) : null;
            const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 25, 1), 100);
            const page = Math.max(parseInt(req.query.page, 10) || 1, 1);

            const [{ items, total }, stats] = await Promise.all([
                Model.listAll({ status, search, limit, offset: (page - 1) * limit }),
                Model.stats(),
            ]);

            return res.status(200).json({
                responseType: 'S',
                responseValue: items.map(formatPayment),
                pagination: { page, limit, total, totalPages: Math.max(Math.ceil(total / limit), 1) },
                stats,
            });
        } catch (error) {
            logger.error('Export payment admin list failed:', error);
            return fail(res, 500, 'Unable to load payments.');
        }
    },

    /** POST /export-payments/admin/review { paymentId, action: approve|reject, remarks } */
    adminReview: async (req, res) => {
        try {
            const { paymentId } = req.body || {};
            const action = String(req.body?.action || '').toLowerCase();
            const remarks = String(req.body?.remarks ?? '').trim().slice(0, MAX_REMARKS_LENGTH);

            const idCheck = validateUuid(paymentId, 'paymentId');
            if (!idCheck.ok) return sendUuidError(res, idCheck.message);
            if (!['approve', 'reject'].includes(action)) return fail(res, 400, 'Action must be approve or reject.');
            if (action === 'reject' && !remarks) return fail(res, 400, 'Add a reason when rejecting a payment.');

            const payment = await Model.readById(paymentId);
            if (!payment) return fail(res, 404, 'Payment not found.');
            if (payment.status !== 'pending') return fail(res, 409, `Payment is already ${payment.status}.`);

            const status = action === 'approve' ? 'approved' : 'rejected';
            const adminId = adminIdOf(req);
            // Legacy rows (no plan) keep the exports_allowed stored on them.
            const plan = findPlan(payment.plan);
            let exportsAllowed = null;
            if (status === 'approved' && plan) exportsAllowed = plan.exports ?? 0;
            const updated = await Model.review(paymentId, {
                status,
                adminId,
                remarks,
                exportsAllowed,
            });
            if (!updated) return fail(res, 409, 'Payment was already reviewed.');

            if (status === 'approved') {
                const label = plan
                    ? planExportsLabel(plan)
                    : planExportsLabel({ exports: payment.exportsAllowed ?? 0 });
                notifyUser(payment.userId, 'PDF export unlocked',
                    `Your payment was verified. You can export your Moi ledger as PDF ${label}.`);
            } else {
                notifyUser(payment.userId, 'Payment not verified',
                    remarks.length > 120 ? `${remarks.slice(0, 117)}...` : remarks);
            }

            return res.status(200).json({
                responseType: 'S',
                responseValue: formatPayment(await Model.readById(paymentId)),
            });
        } catch (error) {
            logger.error('Export payment review failed:', error);
            return fail(res, 500, 'Unable to update payment.');
        }
    },

    /** POST /export-payments/admin/cancel { paymentId, remarks } */
    adminCancel: async (req, res) => {
        try {
            const paymentId = req.body?.paymentId;
            const remarks = String(req.body?.remarks ?? 'Cancelled by admin').trim().slice(0, MAX_REMARKS_LENGTH);
            const idCheck = validateUuid(paymentId, 'paymentId');
            if (!idCheck.ok) return sendUuidError(res, idCheck.message);
            if (!remarks) return fail(res, 400, 'Add a reason when cancelling a payment.');

            const payment = await Model.readById(paymentId);
            if (!payment) return fail(res, 404, 'Payment not found.');
            if (!['pending', 'approved'].includes(payment.status)) {
                return fail(res, 409, `Payment is already ${payment.status}.`);
            }

            const updated = await Model.cancel(paymentId, { adminId: adminIdOf(req), remarks });
            if (!updated) return fail(res, 409, 'Payment was already updated.');
            recordAuditLog({
                userId: payment.userId,
                action: 'EXPORT_PAYMENT_CANCEL',
                entityType: 'export_payment',
                entityId: paymentId,
                summary: `Cancelled export payment ${payment.upiTxnId}`,
                metadata: { previousStatus: payment.status, remarks },
                req,
            });
            notifyUser(payment.userId, 'PDF export payment cancelled',
                payment.status === 'approved'
                    ? 'Your PDF export payment access was cancelled by an administrator.'
                    : 'Your pending PDF export payment was cancelled by an administrator.');
            return res.status(200).json({
                responseType: 'S',
                responseValue: formatPayment(await Model.readById(paymentId)),
            });
        } catch (error) {
            logger.error('Export payment cancellation failed:', error);
            return fail(res, 500, 'Unable to cancel payment.');
        }
    },

    /** DELETE /export-payments/admin/:paymentId — terminal rows only. */
    adminDelete: async (req, res) => {
        try {
            const paymentId = req.params?.paymentId;
            const idCheck = validateUuid(paymentId, 'paymentId');
            if (!idCheck.ok) return sendUuidError(res, idCheck.message);

            const payment = await Model.readById(paymentId);
            if (!payment) return fail(res, 404, 'Payment not found.');
            if (!['rejected', 'cancelled'].includes(payment.status)) {
                return fail(res, 409, 'Only rejected or cancelled payments can be deleted.');
            }
            const deleted = await Model.deleteTerminal(paymentId);
            if (!deleted) return fail(res, 409, 'Payment status changed. Refresh and try again.');

            recordAuditLog({
                userId: payment.userId,
                action: 'EXPORT_PAYMENT_DELETE',
                entityType: 'export_payment',
                entityId: paymentId,
                summary: `Deleted ${payment.status} export payment ${payment.upiTxnId}`,
                metadata: { status: payment.status, amount: payment.amount, plan: payment.plan },
                req,
            });
            return res.status(200).json({ responseType: 'S', responseValue: { deleted: true } });
        } catch (error) {
            logger.error('Export payment deletion failed:', error);
            return fail(res, 500, 'Unable to delete payment.');
        }
    },

    /** GET /export-payments/admin/settings */
    adminGetSettings: async (req, res) => {
        try {
            return res.status(200).json({ responseType: 'S', responseValue: await settingsResponse(req) });
        } catch (error) {
            logger.error('Export payment settings read failed:', error);
            return fail(res, 500, 'Unable to load payment settings.');
        }
    },

    /** PUT /export-payments/admin/settings { upiId, payeeName } (prices are fixed plans) */
    adminSaveSettings: async (req, res) => {
        try {
            const upiId = String(req.body?.upiId ?? '').trim();
            const payeeName = String(req.body?.payeeName ?? '').trim().replace(/\s+/g, ' ');
            const enabled = req.body?.enabled !== false;

            if (upiId && !UPI_ID_PATTERN.test(upiId)) return fail(res, 400, 'Enter a valid UPI ID, e.g. name@okaxis.');
            if (upiId && !payeeName) return fail(res, 400, 'Payee name is required with a UPI ID.');
            if (payeeName.length > 100) return fail(res, 400, 'Payee name must be 100 characters or less.');

            await ExportPaymentSettings.saveDetails({
                upiId,
                payeeName,
                enabled,
                updatedBy: adminIdOf(req),
            });
            return res.status(200).json({ responseType: 'S', responseValue: await settingsResponse(req) });
        } catch (error) {
            if (error?.code === 'ER_NO_SUCH_TABLE') {
                return fail(res, 503, 'Run migrations/create_export_payment_settings.sql first.');
            }
            logger.error('Export payment settings save failed:', error);
            return fail(res, 500, 'Unable to save payment settings.');
        }
    },

    /** POST /export-payments/admin/settings/qr (multipart, field "file") */
    adminUploadQr: (req, res) => {
        qrUpload(req, res, async (uploadError) => {
            try {
                if (uploadError) {
                    const message = uploadError.code === 'LIMIT_FILE_SIZE'
                        ? 'QR image must be 2 MB or smaller.'
                        : uploadError.message || 'Upload failed.';
                    return fail(res, 400, message);
                }
                if (!req.file) return fail(res, 400, 'Choose a QR image to upload (field "file").');

                const ext = detectImageExt(req.file.buffer);
                if (!ext) return fail(res, 400, 'The file is not a valid PNG, JPG or WEBP image.');

                const dir = path.join(UPLOAD_ROOT, QR_SUBDIR);
                await fs.promises.mkdir(dir, { recursive: true });
                const filename = `upi-qr-${Date.now()}-${Math.round(Math.random() * 1e6)}${ext}`;
                await fs.promises.writeFile(path.join(dir, filename), req.file.buffer);

                const previous = (await ExportPaymentSettings.get())?.qrImagePath;
                const relativePath = `uploads/${QR_SUBDIR}/${filename}`;
                try {
                    await ExportPaymentSettings.saveQrImage(relativePath, adminIdOf(req));
                } catch (dbError) {
                    removeStoredQr(relativePath);
                    throw dbError;
                }
                if (previous && previous !== relativePath) removeStoredQr(previous);

                return res.status(200).json({ responseType: 'S', responseValue: await settingsResponse(req) });
            } catch (error) {
                if (error?.code === 'ER_NO_SUCH_TABLE') {
                    return fail(res, 503, 'Run migrations/create_export_payment_settings.sql first.');
                }
                logger.error('Export payment QR upload failed:', error);
                return fail(res, 500, 'Unable to upload QR image.');
            }
        });
    },

    /** DELETE /export-payments/admin/settings/qr */
    adminRemoveQr: async (req, res) => {
        try {
            const previous = (await ExportPaymentSettings.get())?.qrImagePath;
            if (previous) {
                await ExportPaymentSettings.saveQrImage(null, adminIdOf(req));
                removeStoredQr(previous);
            }
            return res.status(200).json({ responseType: 'S', responseValue: await settingsResponse(req) });
        } catch (error) {
            logger.error('Export payment QR remove failed:', error);
            return fail(res, 500, 'Unable to remove QR image.');
        }
    },
};
