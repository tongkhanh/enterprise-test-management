const router = require('express').Router();
const { protect } = require('../middleware/auth');
const { asyncHandler } = require('../middleware/error');
const inbox = require('../controllers/approvalInboxController');

router.get('/approval-inbox/items', protect, asyncHandler(inbox.list));
router.post('/approval-inbox/:type/submit', protect, asyncHandler(inbox.submit));

module.exports = router;
