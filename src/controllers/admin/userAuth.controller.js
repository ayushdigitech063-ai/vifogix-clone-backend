const asyncHandler = require('../../utils/asyncHandler');
const ApiResponse = require('../../utils/ApiResponse');
const ApiError = require('../../utils/ApiError');
const { USER_ROLES } = require('../../constants/roles.constant');
const { 
    registerUser, 
    loginUser, 
    refreshUserToken, 
    logoutUser,
    getUserProfile,
    updateUserProfile
} = require('../../services/userAuth.service');
const { cookieOptions } = require('../../config/cookie.config');

const getCookieNameByRole = (role) => {
    return role === USER_ROLES.SELLER ? 'seller_refreshToken' : 'buyer_refreshToken';
};

// 1. Register
const register = asyncHandler(async (req, res) => {
    const { name, companyName, city, email, password, role, socialProfiles } = req.body;
    const localAvatarPath = req.file?.path || null;

    const { user, accessToken, refreshToken } = await registerUser({
        name,
        companyName,
        city,
        email,
        password,
        role,
        socialProfiles,
        localAvatarPath
    });

    const cookieName = getCookieNameByRole(user.role);
    res.cookie(cookieName, refreshToken, cookieOptions);

    return res
        .status(201)
        .json(ApiResponse(201, { user, accessToken }, 'Account registered successfully'));
});

// 2. Login
const login = asyncHandler(async (req, res) => {
    const { email, password, role } = req.body;

    const { user, accessToken, refreshToken } = await loginUser(email, password, role);

    const cookieName = getCookieNameByRole(user.role);
    res.cookie(cookieName, refreshToken, cookieOptions);

    return res
        .status(200)
        .json(ApiResponse(200, { user, accessToken }, 'Login successful'));
});

// 3A. Seller Refresh Token
const refreshSellerAccessToken = asyncHandler(async (req, res) => {
    const incomingRefreshToken = req.cookies?.seller_refreshToken;

    if (!incomingRefreshToken) {
        throw ApiError(401, 'Seller session expired or refresh token not found');
    }

    const tokens = await refreshUserToken(incomingRefreshToken, USER_ROLES.SELLER);

    res.cookie('seller_refreshToken', tokens.refreshToken, cookieOptions);

    return res
        .status(200)
        .json(ApiResponse(200, { accessToken: tokens.accessToken }, 'Seller access token refreshed successfully'));
});

// 3B. Buyer Refresh Token
const refreshBuyerAccessToken = asyncHandler(async (req, res) => {
    const incomingRefreshToken = req.cookies?.buyer_refreshToken;

    if (!incomingRefreshToken) {
        throw ApiError(401, 'Buyer session expired or refresh token not found');
    }

    const tokens = await refreshUserToken(incomingRefreshToken, USER_ROLES.BUYER);

    res.cookie('buyer_refreshToken', tokens.refreshToken, cookieOptions);

    return res
        .status(200)
        .json(ApiResponse(200, { accessToken: tokens.accessToken }, 'Buyer access token refreshed successfully'));
});

// 4A. Seller Logout
const logoutSeller = asyncHandler(async (req, res) => {
    const incomingRefreshToken = req.cookies?.seller_refreshToken;
    await logoutUser(incomingRefreshToken);

    res.clearCookie('seller_refreshToken', cookieOptions);

    return res
        .status(200)
        .json(ApiResponse(200, {}, 'Seller logged out successfully'));
});

// 4B. Buyer Logout
const logoutBuyer = asyncHandler(async (req, res) => {
    const incomingRefreshToken = req.cookies?.buyer_refreshToken;
    await logoutUser(incomingRefreshToken);

    res.clearCookie('buyer_refreshToken', cookieOptions);

    return res
        .status(200)
        .json(ApiResponse(200, {}, 'Buyer logged out successfully'));
});

// 5. Get User Profile
const getProfile = asyncHandler(async (req, res) => {
    const user = await getUserProfile(req.user._id);

    return res
        .status(200)
        .json(ApiResponse(200, { user }, 'Profile fetched successfully'));
});

// 6. Update User / Seller Profile
const updateProfile = asyncHandler(async (req, res) => {
    const localAvatarPath = req.file?.path || null;
    const updatedUser = await updateUserProfile(req.user._id, req.body, localAvatarPath);

    return res
        .status(200)
        .json(ApiResponse(200, { user: updatedUser }, 'Profile updated successfully'));
});

module.exports = {
    register,
    login,
    refreshSellerAccessToken,
    refreshBuyerAccessToken,
    logoutSeller,
    logoutBuyer,
    getProfile,
    updateProfile
};