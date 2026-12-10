const express = require('express');
const router = express.Router();

const {
    register,
    login,
    refreshSellerAccessToken,
    refreshBuyerAccessToken,
    logoutSeller,
    logoutBuyer,
    getProfile,
    updateProfile
} = require('../controllers/admin/userAuth.controller');

const validate = require('../middlewares/validate.middleware');
const { upload } = require('../middlewares/multer.middleware');
const { removeLocalFile } = require('../utils/cloudinary');
const {
    registerUserSchema,
    loginUserSchema,
    updateProfileSchema
} = require('../validations/userAuth.validation');
const { loginLimiter } = require('../middlewares/rateLimiter.middleware');
const { verifyJWT } = require('../middlewares/auth.middleware');

const validateWithFileCleanup = (schema) => (req, res, next) => {
    validate(schema)(req, res, (err) => {
        if (err && req.file?.path) {
            removeLocalFile(req.file.path);
        }
        next(err);
    });
};

// Public & Cookie-based Endpoints
router.post('/register', upload.single('avatar'), validateWithFileCleanup(registerUserSchema), register);
router.post('/login', validate(loginUserSchema), login);

router.post('/seller/refresh-token', refreshSellerAccessToken);
router.post('/buyer/refresh-token', refreshBuyerAccessToken);

router.post('/seller/logout', logoutSeller);
router.post('/buyer/logout', logoutBuyer);

// Protected Endpoints
router.get('/profile', verifyJWT, getProfile);
router.patch(
    '/profile',
    verifyJWT,
    upload.single('avatar'),
    validateWithFileCleanup(updateProfileSchema),
    updateProfile
);

module.exports = router;