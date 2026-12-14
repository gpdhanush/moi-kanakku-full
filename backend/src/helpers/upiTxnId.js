const UPI_TXN_ID_PATTERN = /^[0-9]{12}$/;
const REPEATED_DIGIT_PATTERN = /^([0-9])\1{11}$/;

const isValidUpiTxnId = (value) => {
    const txnId = String(value ?? '');
    return UPI_TXN_ID_PATTERN.test(txnId) && !REPEATED_DIGIT_PATTERN.test(txnId);
};

module.exports = { isValidUpiTxnId };
