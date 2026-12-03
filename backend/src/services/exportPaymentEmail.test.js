const assert = require('assert');
const { getExportPaymentSubmittedEmailContent } = require('./emailService');

const html = getExportPaymentSubmittedEmailContent({
    userId: 42,
    userName: '<script>alert(1)</script>',
    userEmail: 'person@example.com',
    userMobile: '9876543210',
    plan: 'pack5',
    amount: 49,
    upiTxnId: '123456789012',
});

assert.ok(html.includes('New export payment submitted'));
assert.ok(html.includes('person@example.com'));
assert.ok(html.includes('49.00'));
assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
assert.ok(!html.includes('<script>alert(1)</script>'));

console.log('exportPaymentEmail.test.js: all assertions passed');
