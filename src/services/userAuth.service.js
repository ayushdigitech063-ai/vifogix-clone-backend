const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const User = require('../models/user.model');
const ApiError = require('../utils/ApiError');
const { USER_ROLES } = require('../constants/roles.constant');
const { generateAccessToken, generateRefreshToken } = require('./token.service');
const {
    uploadOnCloudinary,
    deleteFromCloudinary,
    removeLocalFile
} = require('../utils/cloudinary');

const ALLOWED_PUBLIC_ROLES = [USER_ROLES.BUYER, USER_ROLES.SELLER];

// Role ke hisaab se clean user object return karta hai (Buyer ko seller fields nahi dikhengi)
const formatUserByRole = (userDoc) => {
    const u = userDoc?.toObject ? userDoc.toObject() : userDoc;
    if (!u) return null;

    if (u.role === USER_ROLES.SELLER) {
        return {
            _id: u._id,
            name: u.name,
            companyName: u.companyName || null,
            slug: u.slug || null,
            email: u.email,
            role: u.role,
            status: u.status,
            avatar: u.avatar || null,
            tagline: u.tagline || null,
            bio: u.bio || null,
            country: u.country || null,
            city: u.city || null,
            specializations: Array.isArray(u.specializations) ? u.specializations : [],
            experienceYears: u.experienceYears ?? 0,
            responseTime: u.responseTime || 'Within 24 hours',
            websiteUrl: u.websiteUrl || null,
            socialProfiles: {
                linkedin: u.socialProfiles?.linkedin || null,
                facebook: u.socialProfiles?.facebook || null,
                instagram: u.socialProfiles?.instagram || null,
                twitter: u.socialProfiles?.twitter || null,
                youtube: u.socialProfiles?.youtube || null
            },
            showEmailPublicly: u.showEmailPublicly ?? true,
            showSocialLinksPublicly: u.showSocialLinksPublicly ?? true,
            createdAt: u.createdAt,
            updatedAt: u.updatedAt
        };
    }

    // Buyer ke liye sirf clean basic fields
    return {
        _id: u._id,
        name: u.name,
        companyName: u.companyName || null,
        country: u.country || null,
        city: u.city || null,
        email: u.email,
        role: u.role,
        status: u.status,
        createdAt: u.createdAt,
        updatedAt: u.updatedAt
    };
};

const registerUser = async ({
    name,
    companyName,
    city,
    email,
    password,
    role,
    socialProfiles,
    localAvatarPath
}) => {
    let uploadedAvatarUrl = null;

    try {
        if (!ALLOWED_PUBLIC_ROLES.includes(role)) {
            throw ApiError(403, 'Invalid role for public registration.');
        }

        const normalizedEmail = email.toLowerCase().trim();

        // 1. Pehle duplicate email check karein (Cloudinary upload se pehle)
        const existingUser = await User.findOne({ email: normalizedEmail });
        if (existingUser) {
            if (existingUser.isDeleted) {
                throw ApiError(403, 'This email belongs to a deactivated account. Please contact support.');
            }
            throw ApiError(409, 'An account with this email already exists.');
        }

        // 2. Optional avatar upload sirf SELLER ke liye aur saari validations pass hone ke baad
        if (role === USER_ROLES.SELLER && localAvatarPath) {
            const avatarUrl = await uploadOnCloudinary(
                localAvatarPath,
                'marketplace_seller_avatars'
            );
            if (!avatarUrl) {
                throw ApiError(500, 'Failed to upload profile avatar image');
            }
            uploadedAvatarUrl = avatarUrl;
        }

        const saltRounds = 10;
        const hashedPassword = await bcrypt.hash(password, saltRounds);

        const userData = {
            name,
            companyName: companyName || null,
            city: city || null,
            email: normalizedEmail,
            password: hashedPassword,
            role,
            status: role === USER_ROLES.SELLER ? 'PENDING' : 'ACTIVE'
        };

        if (role === USER_ROLES.SELLER) {
            // userData.slug = null; // Admin verify karte waqt assign karega
            userData.avatar = uploadedAvatarUrl;
            if (socialProfiles) {
                userData.socialProfiles = {
                    linkedin: socialProfiles.linkedin || null,
                    facebook: socialProfiles.facebook || null,
                    instagram: socialProfiles.instagram || null,
                    twitter: null,
                    youtube: null
                };
            }
        }

        const newUser = await User.create(userData);

        const accessToken = generateAccessToken(newUser);
        const refreshToken = generateRefreshToken(newUser);

        newUser.refreshToken = refreshToken;
        await newUser.save({ validateBeforeSave: false });

        return {
            user: formatUserByRole(newUser),
            accessToken,
            refreshToken
        };
    } catch (error) {
        if (uploadedAvatarUrl) {
            await deleteFromCloudinary(uploadedAvatarUrl).catch(() => {});
        }
        throw error;
    } finally {
        removeLocalFile(localAvatarPath);
    }
};

const loginUser = async (email, password, expectedRole) => {
    const user = await User.findOne({
        email: email.toLowerCase().trim(),
        isDeleted: { $ne: true }
    });

    if (!user) {
        throw ApiError(401, 'Invalid email or password.');
    }

    if (!ALLOWED_PUBLIC_ROLES.includes(user.role)) {
        throw ApiError(403, 'Staff accounts must login through their dedicated portal.');
    }

    if (user.role !== expectedRole) {
        throw ApiError(401, 'Invalid email or password.');
    }

    if (user.status === 'SUSPENDED' || user.status === 'REJECTED') {
        throw ApiError(403, `Your account has been ${user.status.toLowerCase()}. Please contact support.`);
    }

    // if (user.status === 'PENDING') {
    //     throw ApiError(403, 'Your account is pending admin approval.');
    // }

    const isPasswordValid = await bcrypt.compare(password, user.password);
    if (!isPasswordValid) {
        throw ApiError(401, 'Invalid email or password.');
    }

    const accessToken = generateAccessToken(user);
    const refreshToken = generateRefreshToken(user);

    user.refreshToken = refreshToken;
    await user.save({ validateBeforeSave: false });

    return {
        user: formatUserByRole(user),
        accessToken,
        refreshToken
    };
};

const refreshUserToken = async (incomingRefreshToken, expectedRole) => {
    if (!incomingRefreshToken) {
        throw ApiError(401, 'Unauthorized request. Refresh token missing.');
    }

    let decoded;
    try {
        decoded = jwt.verify(incomingRefreshToken, process.env.REFRESH_TOKEN_SECRET);
    } catch (err) {
        throw ApiError(401, 'Refresh token expired or invalid');
    }

    const user = await User.findById(decoded._id);
    if (!user || user.isDeleted) {
        throw ApiError(401, 'User account does not exist');
    }

    if (!ALLOWED_PUBLIC_ROLES.includes(user.role)) {
        throw ApiError(403, 'Staff accounts cannot refresh via user portal.');
    }

    if (expectedRole && user.role !== expectedRole) {
        throw ApiError(403, `Access denied. Expected ${expectedRole} session.`);
    }

    if (user.status === 'SUSPENDED' || user.status === 'REJECTED') {
        throw ApiError(403, `Your account has been ${user.status.toLowerCase()}.`);
    }

    // if (user.status === 'PENDING') {
    //     throw ApiError(403, 'Your account is pending admin approval.');
    // }

    if (user.refreshToken !== incomingRefreshToken) {
        throw ApiError(401, 'Refresh token is expired or already used');
    }

    const newAccessToken = generateAccessToken(user);
    const newRefreshToken = generateRefreshToken(user);

    user.refreshToken = newRefreshToken;
    await user.save({ validateBeforeSave: false });

    return {
        accessToken: newAccessToken,
        refreshToken: newRefreshToken
    };
};

const logoutUser = async (incomingRefreshToken) => {
    if (!incomingRefreshToken) return;

    await User.findOneAndUpdate(
        { refreshToken: incomingRefreshToken },
        { $set: { refreshToken: null } },
        { new: true }
    );
};

const getUserProfile = async (userId) => {
    const user = await User.findOne({
        _id: userId,
        isDeleted: { $ne: true }
    }).lean();

    if (!user) {
        throw ApiError(404, 'User profile not found');
    }

    return formatUserByRole(user);
};

const updateUserProfile = async (userId, payload, localAvatarPath = null) => {
    let newAvatarUrl = null;

    try {
        const user = await User.findOne({
            _id: userId,
            role: { $in: ALLOWED_PUBLIC_ROLES },
            isDeleted: { $ne: true }
        });

        if (!user) {
            throw ApiError(404, 'User account not found');
        }

        // 1. Avatar upload sirf SELLER ke liye allow karein
        if (user.role === USER_ROLES.SELLER && localAvatarPath) {
            const uploadedUrl = await uploadOnCloudinary(
                localAvatarPath,
                'marketplace_seller_avatars'
            );
            if (!uploadedUrl) {
                throw ApiError(500, 'Failed to upload profile avatar image');
            }
            newAvatarUrl = uploadedUrl;
        }

        // 2. Role ke hisaab se allowed fields update karein
        const allowedFields =
            user.role === USER_ROLES.SELLER
                ? [
                      'name',
                      'companyName',
                      'tagline',
                      'bio',
                      'country',
                      'city',
                      'specializations',
                      'experienceYears',
                      'responseTime',
                      'websiteUrl',
                      'showEmailPublicly',
                      'showSocialLinksPublicly'
                  ]
                : ['name', 'companyName', 'country', 'city'];

        for (const field of allowedFields) {
            if (payload[field] !== undefined) {
                user[field] = payload[field];
            }
        }

        // 3. Seller ke socialProfiles merge karein (kam se kam 1 primary social link bacha rehna zaroori)
        if (user.role === USER_ROLES.SELLER && payload.socialProfiles) {
            const mergedSocials = {
                linkedin:
                    payload.socialProfiles.linkedin !== undefined
                        ? payload.socialProfiles.linkedin
                        : user.socialProfiles?.linkedin || null,
                facebook:
                    payload.socialProfiles.facebook !== undefined
                        ? payload.socialProfiles.facebook
                        : user.socialProfiles?.facebook || null,
                instagram:
                    payload.socialProfiles.instagram !== undefined
                        ? payload.socialProfiles.instagram
                        : user.socialProfiles?.instagram || null,
                twitter:
                    payload.socialProfiles.twitter !== undefined
                        ? payload.socialProfiles.twitter
                        : user.socialProfiles?.twitter || null,
                youtube:
                    payload.socialProfiles.youtube !== undefined
                        ? payload.socialProfiles.youtube
                        : user.socialProfiles?.youtube || null
            };

            if (!mergedSocials.linkedin && !mergedSocials.facebook && !mergedSocials.instagram) {
                throw ApiError(
                    400,
                    'At least one primary social media profile (LinkedIn, Facebook, or Instagram) must remain active'
                );
            }

            user.socialProfiles = mergedSocials;
        }

        const oldAvatarUrl = user.avatar;
        if (user.role === USER_ROLES.SELLER && newAvatarUrl) {
            user.avatar = newAvatarUrl;
        }

        await user.save();

        // 4. Purani Cloudinary avatar image safely delete karein
        if (user.role === USER_ROLES.SELLER && newAvatarUrl && oldAvatarUrl && oldAvatarUrl !== newAvatarUrl) {
            await deleteFromCloudinary(oldAvatarUrl).catch(() => {});
        }

        return formatUserByRole(user);
    } catch (error) {
        if (newAvatarUrl) {
            await deleteFromCloudinary(newAvatarUrl).catch(() => {});
        }
        throw error;
    } finally {
        removeLocalFile(localAvatarPath);
    }
};

module.exports = {
    registerUser,
    loginUser,
    refreshUserToken,
    logoutUser,
    getUserProfile,
    updateUserProfile
};