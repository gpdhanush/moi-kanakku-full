const assert = require('assert');
const { isValidUpiTxnId } = require('./upiTxnId');

assert.strictEqual(isValidUpiTxnId('123456789012'), true);
assert.strictEqual(isValidUpiTxnId('000000000000'), false);
assert.strictEqual(isValidUpiTxnId('111111111111'), false);
assert.strictEqual(isValidUpiTxnId('11111111111'), false);
assert.strictEqual(isValidUpiTxnId('12345678901A'), false);
assert.strictEqual(isValidUpiTxnId(' 123456789012'), false);

for (let digit = 0; digit <= 9; digit += 1) {
    assert.strictEqual(isValidUpiTxnId(String(digit).repeat(12)), false);
}

console.log('upiTxnId tests passed');
