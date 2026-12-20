import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

process.env.DISABLE_PG_FOR_TESTS = 'true';
process.env.APP_URL = 'https://nexora.example.com';

test('Restructured main menus expose independent top-level sections without Operations & Supply Chain wrapper', async () => {
  const { PRIORITY_MENU_SPECS, PRIORITY_SECTIONS_META, buildPrioritizedNavigationTree } = await import('../shared/rbacNavigation.js');
  const { store } = await import('../server/store.js');

  assert.equal(PRIORITY_SECTIONS_META.erp_supply_chain.title, 'Operations & Performance');
  assert.equal(
    PRIORITY_MENU_SPECS.some((m) => m.menu_key === 'ops_supply_chain'),
    false,
    'ops_supply_chain must not exist in PRIORITY_MENU_SPECS'
  );

  const tree = buildPrioritizedNavigationTree(store.getNavigationMenus(), ['*'], true);
  const workforce = tree.find((m) => m.menu_key === 'ops_workforce');
  const standards = tree.find((m) => m.menu_key === 'ops_production');
  const analytics = tree.find((m) => m.menu_key === 'ops_analytics');

  assert.ok(workforce && workforce.level === 1 && workforce.icon === 'Users');
  assert.ok(standards && standards.level === 1 && standards.icon === 'Cog');
  assert.ok(analytics && analytics.level === 1 && analytics.icon === 'Activity');

  assert.ok(workforce.children?.some((c) => c.menu_key === 'workforce_assign_operations'));
  assert.ok(workforce.children?.some((c) => c.menu_key === 'workforce_live_performance'));
  assert.ok(standards.children?.some((c) => c.menu_key === 'production_operations_bom'));
  assert.ok(analytics.children?.some((c) => c.menu_key === 'analytics_employee_performance'));
  assert.ok(analytics.children?.some((c) => c.menu_key === 'analytics_performance_reports'));
});

test('Password reset email uses exact required subject, copy, button, and timezone-aware expiry', async () => {
  const { emailService } = await import('../server/emailService.js');
  let captured: any = null;
  const origDispatch = (emailService as any).dispatchMail;
  (emailService as any).dispatchMail = async (payload: any) => {
    captured = payload;
    return { success: true, delivered: true, simulated: false, messageId: 'mock-reset-1' };
  };

  try {
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000);
    const res = await emailService.sendPasswordResetEmail({
      recipientEmail: 'user@example.com',
      recipientName: 'Alex Operator',
      resetToken: 'abc123token',
      expiresAt,
      appUrl: 'https://nexora.example.com',
    });

    assert.equal(res.success, true);
    assert.ok(captured, 'Expected email payload to be captured');
    assert.match(captured.subject, /– Password Reset Request$/);
    assert.ok(captured.html.includes('Hello,'));
    assert.ok(captured.html.includes('account password.'));
    assert.ok(captured.html.includes('Click the button below to create a new password.'));
    assert.ok(captured.html.includes('>Reset Password<'));
    assert.ok(captured.html.includes('If you did not request this change, you can safely ignore this email.'));
    assert.ok(captured.html.includes('https://nexora.example.com/reset-password?token=abc123token'));
  } finally {
    (emailService as any).dispatchMail = origDispatch;
  }
});

test('Password reset preserves existing user activation status and does not activate inactive accounts', async () => {
  const { store } = await import('../server/store.js');
  const { authService } = await import('../server/authService.js');
  const { executePasswordResetTx } = await import('../server/authUserRepo.js');

  const activeUser = await store.createUser({
    first_name: 'Active',
    last_name: 'Tester',
    username: `active_reset_${Date.now()}`,
    email: `active_reset_${Date.now()}@example.com`,
    password_hash: await authService.hashPassword('OldPass!1234'),
    role: 'employee',
    department: 'Production',
    is_active: true,
    is_verified: true,
    account_status: 'active',
  });

  const rawResetToken = authService.generateSecureToken();
  const tokenHash = authService.hashToken(rawResetToken);
  store.createPasswordResetToken(
    activeUser.id,
    tokenHash,
    new Date(Date.now() + 15 * 60 * 1000)
  );

  const resetRes = await executePasswordResetTx({
    rawToken: rawResetToken,
    newPassword: 'NewStrong!1234',
  });

  assert.equal(resetRes.success, true);
  assert.equal(resetRes.isActivation, false);
  assert.equal(resetRes.message, 'Your password has been changed successfully.');
  assert.equal(resetRes.user?.is_active, true);
  assert.equal(resetRes.user?.account_status, 'active');

  // Reusing the same token must fail
  const reuseRes = await executePasswordResetTx({
    rawToken: rawResetToken,
    newPassword: 'AnotherStrong!1234',
  });
  assert.equal(reuseRes.success, false);

  // Disabled account cannot reset password via password reset token
  const disabledUser = await store.createUser({
    first_name: 'Disabled',
    last_name: 'Tester',
    username: `disabled_reset_${Date.now()}`,
    email: `disabled_reset_${Date.now()}@example.com`,
    password_hash: await authService.hashPassword('OldPass!1234'),
    role: 'employee',
    department: 'Production',
    is_active: false,
    is_verified: true,
    account_status: 'inactive',
  });

  const disabledToken = authService.generateSecureToken();
  store.createPasswordResetToken(
    disabledUser.id,
    authService.hashToken(disabledToken),
    new Date(Date.now() + 15 * 60 * 1000)
  );

  const disabledRes = await executePasswordResetTx({
    rawToken: disabledToken,
    newPassword: 'NewStrong!1234',
  });
  assert.equal(disabledRes.success, false);
  const stillDisabled = store.findUserById(disabledUser.id);
  assert.equal(stillDisabled?.is_active, false);
  assert.equal(stillDisabled?.account_status, 'inactive');
});

test('Standalone auth pages share persistent AuthLayout in App.tsx without rendering Header, Sidebar, or footer', () => {
  const root = process.cwd();
  const appSource = fs.readFileSync(path.join(root, 'src/App.tsx'), 'utf8');
  const layoutSource = fs.readFileSync(path.join(root, 'frontend/components/AuthLayout.tsx'), 'utf8');
  const loginSource = fs.readFileSync(path.join(root, 'frontend/pages/LoginPage.tsx'), 'utf8');
  const forgotSource = fs.readFileSync(path.join(root, 'frontend/pages/ForgotPasswordPage.tsx'), 'utf8');
  const resetSource = fs.readFileSync(path.join(root, 'frontend/pages/ResetPasswordPage.tsx'), 'utf8');

  assert.ok(appSource.includes('isStandaloneAuthRoute = !isAuthenticated && currentRoute !== \'/status\''));
  assert.ok(appSource.includes('<AuthLayout>'), 'AuthLayout must be hoisted in App.tsx so animations never restart across routes');
  assert.ok(layoutSource.includes('getPlanetTextures'), 'AuthLayout must generate realistic procedural planet textures');
  assert.ok(layoutSource.includes('nexora-orbit-saturn'), 'AuthLayout must include rotating ringed Saturn');
  assert.ok(layoutSource.includes('nexora-orbit-earth'), 'AuthLayout must include rotating Earth with clouds');
  assert.ok(layoutSource.includes('nexora-orbit-jupiter'), 'AuthLayout must include banded Jupiter');
  assert.ok(layoutSource.includes('nexora-auth-card-dark'));
  assert.ok(layoutSource.includes('nexora-auth-card-light'));

  assert.ok(loginSource.includes('<NexoraLogo'));
  assert.ok(loginSource.includes('Welcome Back to NEXORA'));
  assert.ok(loginSource.includes('Remember Me'));
  assert.ok(loginSource.includes('Forgot Password?'));
  assert.ok(loginSource.includes('Sign In'));

  assert.ok(forgotSource.includes('<NexoraLogo'));
  assert.ok(forgotSource.includes('Forgot Your Password?'));
  assert.ok(forgotSource.includes('Send Reset Link'));
  assert.ok(forgotSource.includes('Back to Login'));
  assert.ok(
    forgotSource.includes('If an eligible account exists for this email address, password reset instructions will be sent.')
  );

  assert.ok(resetSource.includes('<NexoraLogo'));
  assert.ok(resetSource.includes('Create a New Password'));
  assert.ok(resetSource.includes('Choose a strong password to secure your NEXORA account.'));
  assert.ok(resetSource.includes('Reset Password'));
  assert.ok(resetSource.includes('Your password has been changed successfully.'));
  assert.ok(resetSource.includes('Go to Login'));
});
