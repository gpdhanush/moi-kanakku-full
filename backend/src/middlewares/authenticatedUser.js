function bindAuthenticatedUser(req, res, next) {
    const userId = req.user?.userId;
    if (userId === undefined || userId === null || userId === '') {
        return res.status(401).json({
            responseType: 'F',
            responseValue: { message: 'Authentication required.' }
        });
    }

    const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body)
        ? req.body
        : {};
    const authenticatedId = String(userId);
    const providedIds = [
        body.userId,
        ...(Array.isArray(body.transactions)
            ? body.transactions
                .filter((transaction) => transaction && typeof transaction === 'object')
                .map((transaction) => transaction.userId)
            : [])
    ].filter((value) => value !== undefined && value !== null && String(value).trim() !== '');

    if (providedIds.some((providedId) => String(providedId) !== authenticatedId)) {
        return res.status(403).json({
            responseType: 'F',
            responseValue: { message: "You cannot access another user's records." }
        });
    }

    req.authenticatedUserId = authenticatedId;
    req.body = { ...body, userId };
    if (Array.isArray(body.transactions)) {
        req.body.transactions = body.transactions.map((transaction) => {
            if (!transaction || typeof transaction !== 'object' || Array.isArray(transaction)) {
                return transaction;
            }
            return { ...transaction, userId };
        });
    }
    return next();
}

module.exports = { bindAuthenticatedUser };
