'use strict';
/* [SRV-09 2026-11-20] The ONE administrator policy for every Cloud Functions module.
 *
 *  admin       : custom claim admin:true, role:'admin' or superAdmin:true,
 *                or a VERIFIED e-mail listed in ADMIN_EMAILS,
 *                or a super admin (below).
 *  super admin : custom claim superAdmin:true, role:'superAdmin',
 *                or a VERIFIED e-mail listed in SUPER_ADMIN_EMAILS (no fallback to ADMIN_EMAILS).
 *  An e-mail only counts when the ID token says email_verified === true.
 *  No address is hard-coded in source: the owner's address belongs in SUPER_ADMIN_EMAILS (functions/.env.<project>).
 *
 *  Accepts either a callable request ({auth:{uid, token}}), an auth object ({uid, token}) or a bare token.
 *  admin-authority.js re-exports these functions unchanged, so every module now agrees. */
function emailsFrom(name) {
    return String(process.env[name] || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
}
function tokenFrom(x) {
    if (!x) return null;
    if (x.auth && typeof x.auth === 'object') return x.auth.token || {};   // callable request
    if (x.token && typeof x.token === 'object') return x.token;            // auth object
    if (typeof x === 'object' && ('uid' in x || 'email' in x || 'admin' in x || 'role' in x || 'superAdmin' in x || 'email_verified' in x)) return x; // token
    return null;
}
function signedIn(x) {
    if (!x) return false;
    if (x.auth !== undefined) return !!(x.auth && x.auth.uid);
    if (x.token !== undefined) return !!x.uid || !!(x.token && x.token.uid);
    return !!tokenFrom(x);
}
function verifiedEmail(t) {
    return (t && t.email && t.email_verified === true) ? String(t.email).toLowerCase() : '';
}
/* [SECURITY HARDENING PHASE 1 2026-12-30 · F4] Explicit permission matrix.
 * Super Admin = every permission (the only role that is not a list).
 * Plain `admin` (legacy claim admin:true / role:'admin' / ADMIN_EMAILS) gets ONLY the explicit list below:
 * no '*', no finance.manage, no security.manage, no pricing/coupons, no audit.read, no Super Admin powers.
 * Scoped roles map to the owner's four departments (see REPORT-SECURITY-HARDENING-PHASE1). */
const ADMIN_ROLE_PERMISSIONS = Object.freeze({
    superAdmin: Object.freeze(['*']),
    financeAdmin: Object.freeze(['finance.read', 'finance.manage', 'audit.read']),
    marketplaceAdmin: Object.freeze(['marketplace.read', 'marketplace.manage', 'orders.read', 'orders.manage']), // Operations
    customerSupportAdmin: Object.freeze(['support.read', 'support.manage', 'users.read', 'orders.read']),
    moderationAdmin: Object.freeze(['moderation.read', 'moderation.manage', 'reports.read']),
    securityAdmin: Object.freeze(['security.read', 'security.manage', 'users.read', 'audit.read'])
});
const LEGACY_ADMIN_PERMISSIONS = Object.freeze([
    'marketplace.read', 'marketplace.manage', 'orders.read', 'orders.manage',
    'moderation.read', 'moderation.manage', 'reports.read',
    'support.read', 'support.manage', 'users.read'
    // [PHASE 1 FINAL 2026-12-30] no audit.read by default: plain admin gets audit only through an explicit role (finance / security).
]);
const SCOPED_ADMIN_ROLES = new Set(Object.keys(ADMIN_ROLE_PERMISSIONS).filter(role => role !== 'superAdmin'));
function roleOf(x) {
    if (!signedIn(x)) return '';
    const t = tokenFrom(x) || {};
    if (t.superAdmin === true || t.role === 'superAdmin') return 'superAdmin';
    const email = verifiedEmail(t);
    const superEmails = emailsFrom('SUPER_ADMIN_EMAILS');
    if (email && superEmails.includes(email)) return 'superAdmin';
    if (SCOPED_ADMIN_ROLES.has(t.role)) return t.role;
    if (t.role === 'support') return 'customerSupportAdmin';
    // [CONTROL-PLANE 2026-12-29] ADMIN_EMAILS never grant Super Admin, even when SUPER_ADMIN_EMAILS is empty.
    const adminEmails = emailsFrom('ADMIN_EMAILS');
    if (t.admin === true || t.role === 'admin' || (email && adminEmails.includes(email))) return 'admin';
    return '';
}
function isSuperAdmin(x) {
    return roleOf(x) === 'superAdmin';
}
function isAdmin(x) {
    const role = roleOf(x);
    return role === 'admin' || role === 'superAdmin';
}
function hasAdminAccess(x) {
    return roleOf(x) !== '';
}
function permissionsOfRole(role) {
    if (role === 'superAdmin') return ['*'];
    if (role === 'admin') return [...LEGACY_ADMIN_PERMISSIONS];
    return role ? [...(ADMIN_ROLE_PERMISSIONS[role] || [])] : [];
}
function hasPermission(x, permission) {
    const perms = permissionsOfRole(roleOf(x));
    return perms.includes('*') || perms.includes(permission);
}
function permissionsFor(x) {
    return permissionsOfRole(roleOf(x));
}
module.exports = { ADMIN_ROLE_PERMISSIONS, LEGACY_ADMIN_PERMISSIONS, permissionsOfRole, hasAdminAccess, hasPermission, isAdmin, isSuperAdmin, permissionsFor, roleOf, verifiedEmail, emailsFrom, tokenFrom };
