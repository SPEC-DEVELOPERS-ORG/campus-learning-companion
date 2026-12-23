/**
 * EMAIL SERVICE
 * Adapter for transactional email delivery using Resend.
 *
 * RESPONSIBILITIES:
 * - Send verification emails with secure tokens
 * - Send password reset emails
 * - Send password change notifications
 * - Handle delivery failures explicitly
 * - Never expose raw tokens in logs
 *
 * SECURITY:
 * - Tokens are only sent via email (never in API responses)
 * - Email delivery failures are logged but not exposed to users
 * - API credentials read from environment variables only
 * - HTML content is escaped to prevent injection attacks
 *
 * TESTING:
 * - Mock Resend in tests using dependency injection
 * - Set NODE_ENV=test to use mock implementation
 */

import { Resend } from 'resend';
import { env } from '../../config/env.js';

/**
 * Escape HTML to prevent injection attacks.
 * @param {string} value - The value to escape
 * @returns {string} HTML-safe string
 */
function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Initialize Resend client
let resendClient = null;

/**
 * Get or create Resend client.
 * Returns mock in test environment.
 */
function getResendClient() {
  // Test mode: return mock client
  if (env.nodeEnv === 'test') {
    return {
      emails: {
        send: async () => ({
          data: { id: 'mock-email-id' },
          error: null,
        }),
      },
    };
  }

  // Production/development: use real Resend client
  if (!resendClient) {
    if (!env.resendApiKey) {
      throw new Error('RESEND_API_KEY environment variable is not configured');
    }
    resendClient = new Resend(env.resendApiKey);
  }

  return resendClient;
}

/**
 * Normalize a Resend send response.
 * The SDK resolves with { data, error } and does not throw for API failures.
 *
 * @param {{ data?: { id?: string } | null, error?: { message?: string } | null } | null} result
 * @returns {{ success: boolean, messageId?: string, error?: string }}
 */
export function normalizeSendResult(result) {
  if (result?.error) {
    return { success: false, error: result.error.message || 'Email delivery failed' };
  }

  const messageId = result?.data?.id;
  if (!messageId) {
    return { success: false, error: 'Email provider returned no message ID' };
  }

  return { success: true, messageId };
}

/**
 * Send email verification link.
 *
 * @param {Object} params
 * @param {string} params.email - Recipient email address
 * @param {string} params.fullName - Recipient full name
 * @param {string} params.verificationToken - Raw verification token (not hash)
 * @returns {Promise<{ success: boolean, messageId?: string, error?: string }>}
 *
 * SECURITY:
 * - Never log the raw token
 * - Token is only included in email link
 * - Email delivery failure returns success: false
 */
export async function sendVerificationEmail({ email, fullName, verificationToken }) {
  try {
    const verificationUrl = `${env.appUrl}/verify-email?token=${verificationToken}`;
    const resend = getResendClient();

    const result = await resend.emails.send({
      from: `${env.emailFromName} <${env.emailFrom}>`,
      to: email,
      subject: 'Verify your email address',
      html: `
        <!DOCTYPE html>
        <html>
          <head>
            <meta charset="utf-8">
            <meta name="viewport" content="width=device-width, initial-scale=1.0">
            <title>Verify Your Email</title>
          </head>
          <body style="margin: 0; padding: 0; font-family: Arial, sans-serif; background-color: #f4f4f4;">
            <table role="presentation" style="width: 100%; border-collapse: collapse;">
              <tr>
                <td align="center" style="padding: 40px 0;">
                  <table role="presentation" style="width: 600px; border-collapse: collapse; background-color: #ffffff; border-radius: 8px; box-shadow: 0 2px 4px rgba(0,0,0,0.1);">
                    <!-- Header -->
                    <tr>
                      <td style="padding: 40px 40px 20px 40px; text-align: center;">
                        <h1 style="margin: 0; color: #333333; font-size: 24px; font-weight: 600;">
                          Welcome to Campus Learning Companion
                        </h1>
                      </td>
                    </tr>
                    
                    <!-- Content -->
                    <tr>
                      <td style="padding: 20px 40px;">
                        <p style="margin: 0 0 16px 0; color: #666666; font-size: 16px; line-height: 1.5;">
                          Hi ${escapeHtml(fullName)},
                        </p>
                        <p style="margin: 0 0 16px 0; color: #666666; font-size: 16px; line-height: 1.5;">
                          Thank you for registering! Please verify your email address by clicking the button below:
                        </p>
                      </td>
                    </tr>
                    
                    <!-- Button -->
                    <tr>
                      <td style="padding: 20px 40px;">
                        <table role="presentation" style="margin: 0 auto;">
                          <tr>
                            <td style="border-radius: 4px; background-color: #007bff;">
                              <a href="${verificationUrl}" target="_blank" style="display: inline-block; padding: 14px 32px; color: #ffffff; text-decoration: none; font-size: 16px; font-weight: 600;">
                                Verify Email Address
                              </a>
                            </td>
                          </tr>
                        </table>
                      </td>
                    </tr>
                    
                    <!-- Alternative link -->
                    <tr>
                      <td style="padding: 20px 40px;">
                        <p style="margin: 0 0 8px 0; color: #666666; font-size: 14px; line-height: 1.5;">
                          Or copy and paste this link into your browser:
                        </p>
                        <p style="margin: 0; color: #007bff; font-size: 14px; word-break: break-all;">
                          ${verificationUrl}
                        </p>
                      </td>
                    </tr>
                    
                    <!-- Expiry notice -->
                    <tr>
                      <td style="padding: 20px 40px;">
                        <p style="margin: 0; color: #999999; font-size: 14px; line-height: 1.5;">
                          This link will expire in 24 hours. If you didn't create this account, please ignore this email.
                        </p>
                      </td>
                    </tr>
                    
                    <!-- Footer -->
                    <tr>
                      <td style="padding: 20px 40px; border-top: 1px solid #eeeeee;">
                        <p style="margin: 0; color: #999999; font-size: 12px; line-height: 1.5; text-align: center;">
                          © 2024 Campus Learning Companion. All rights reserved.
                        </p>
                      </td>
                    </tr>
                  </table>
                </td>
              </tr>
            </table>
          </body>
        </html>
      `,
    });

    const sendResult = normalizeSendResult(result);
    if (!sendResult.success) {
      console.error(`[Email] Failed to send verification email to ${email}:`, sendResult.error);
      return sendResult;
    }

    // Log success (without token)
    console.log(`[Email] Verification email sent to ${email} (ID: ${sendResult.messageId})`);

    return sendResult;
  } catch (error) {
    // Log error (without token)
    console.error(`[Email] Failed to send verification email to ${email}:`, error.message);

    return {
      success: false,
      error: error.message,
    };
  }
}

/**
 * Send password reset link.
 *
 * @param {Object} params
 * @param {string} params.email - Recipient email address
 * @param {string} params.fullName - Recipient full name
 * @param {string} params.resetToken - Raw reset token (not hash)
 * @returns {Promise<{ success: boolean, messageId?: string, error?: string }>}
 *
 * SECURITY:
 * - Never log the raw token
 * - Token expires in 15 minutes
 * - Generic response prevents user enumeration
 */
export async function sendPasswordResetEmail({ email, fullName, resetToken }) {
  try {
    const resetUrl = `${env.appUrl}/reset-password?token=${resetToken}`;
    const resend = getResendClient();

    const result = await resend.emails.send({
      from: `${env.emailFromName} <${env.emailFrom}>`,
      to: email,
      subject: 'Reset your password',
      html: `
        <!DOCTYPE html>
        <html>
          <head>
            <meta charset="utf-8">
            <meta name="viewport" content="width=device-width, initial-scale=1.0">
            <title>Reset Your Password</title>
          </head>
          <body style="margin: 0; padding: 0; font-family: Arial, sans-serif; background-color: #f4f4f4;">
            <table role="presentation" style="width: 100%; border-collapse: collapse;">
              <tr>
                <td align="center" style="padding: 40px 0;">
                  <table role="presentation" style="width: 600px; border-collapse: collapse; background-color: #ffffff; border-radius: 8px; box-shadow: 0 2px 4px rgba(0,0,0,0.1);">
                    <!-- Header -->
                    <tr>
                      <td style="padding: 40px 40px 20px 40px; text-align: center;">
                        <h1 style="margin: 0; color: #333333; font-size: 24px; font-weight: 600;">
                          Password Reset Request
                        </h1>
                      </td>
                    </tr>
                    
                    <!-- Content -->
                    <tr>
                      <td style="padding: 20px 40px;">
                        <p style="margin: 0 0 16px 0; color: #666666; font-size: 16px; line-height: 1.5;">
                          Hi ${escapeHtml(fullName)},
                        </p>
                        <p style="margin: 0 0 16px 0; color: #666666; font-size: 16px; line-height: 1.5;">
                          We received a request to reset your password. Click the button below to create a new password:
                        </p>
                      </td>
                    </tr>
                    
                    <!-- Button -->
                    <tr>
                      <td style="padding: 20px 40px;">
                        <table role="presentation" style="margin: 0 auto;">
                          <tr>
                            <td style="border-radius: 4px; background-color: #dc3545;">
                              <a href="${resetUrl}" target="_blank" style="display: inline-block; padding: 14px 32px; color: #ffffff; text-decoration: none; font-size: 16px; font-weight: 600;">
                                Reset Password
                              </a>
                            </td>
                          </tr>
                        </table>
                      </td>
                    </tr>
                    
                    <!-- Alternative link -->
                    <tr>
                      <td style="padding: 20px 40px;">
                        <p style="margin: 0 0 8px 0; color: #666666; font-size: 14px; line-height: 1.5;">
                          Or copy and paste this link into your browser:
                        </p>
                        <p style="margin: 0; color: #dc3545; font-size: 14px; word-break: break-all;">
                          ${resetUrl}
                        </p>
                      </td>
                    </tr>
                    
                    <!-- Expiry and security notice -->
                    <tr>
                      <td style="padding: 20px 40px;">
                        <p style="margin: 0 0 16px 0; color: #999999; font-size: 14px; line-height: 1.5;">
                          This link will expire in 15 minutes for security reasons.
                        </p>
                        <p style="margin: 0; color: #999999; font-size: 14px; line-height: 1.5;">
                          If you didn't request a password reset, please ignore this email or contact support if you have concerns.
                        </p>
                      </td>
                    </tr>
                    
                    <!-- Footer -->
                    <tr>
                      <td style="padding: 20px 40px; border-top: 1px solid #eeeeee;">
                        <p style="margin: 0; color: #999999; font-size: 12px; line-height: 1.5; text-align: center;">
                          © 2024 Campus Learning Companion. All rights reserved.
                        </p>
                      </td>
                    </tr>
                  </table>
                </td>
              </tr>
            </table>
          </body>
        </html>
      `,
    });

    const sendResult = normalizeSendResult(result);
    if (!sendResult.success) {
      console.error(`[Email] Failed to send password reset email to ${email}:`, sendResult.error);
      return sendResult;
    }

    // Log success (without token)
    console.log(`[Email] Password reset email sent to ${email} (ID: ${sendResult.messageId})`);

    return sendResult;
  } catch (error) {
    // Log error (without token)
    console.error(`[Email] Failed to send password reset email to ${email}:`, error.message);

    return {
      success: false,
      error: error.message,
    };
  }
}

/**
 * Send password change notification.
 *
 * @param {Object} params
 * @param {string} params.email - Recipient email address
 * @param {string} params.fullName - Recipient full name
 * @returns {Promise<{ success: boolean, messageId?: string, error?: string }>}
 */
export async function sendPasswordChangedNotification({ email, fullName }) {
  try {
    const resend = getResendClient();

    const result = await resend.emails.send({
      from: `${env.emailFromName} <${env.emailFrom}>`,
      to: email,
      subject: 'Your password has been changed',
      html: `
        <!DOCTYPE html>
        <html>
          <head>
            <meta charset="utf-8">
            <meta name="viewport" content="width=device-width, initial-scale=1.0">
            <title>Password Changed</title>
          </head>
          <body style="margin: 0; padding: 0; font-family: Arial, sans-serif; background-color: #f4f4f4;">
            <table role="presentation" style="width: 100%; border-collapse: collapse;">
              <tr>
                <td align="center" style="padding: 40px 0;">
                  <table role="presentation" style="width: 600px; border-collapse: collapse; background-color: #ffffff; border-radius: 8px; box-shadow: 0 2px 4px rgba(0,0,0,0.1);">
                    <!-- Header -->
                    <tr>
                      <td style="padding: 40px 40px 20px 40px; text-align: center;">
                        <h1 style="margin: 0; color: #333333; font-size: 24px; font-weight: 600;">
                          Password Changed Successfully
                        </h1>
                      </td>
                    </tr>
                    
                    <!-- Content -->
                    <tr>
                      <td style="padding: 20px 40px;">
                        <p style="margin: 0 0 16px 0; color: #666666; font-size: 16px; line-height: 1.5;">
                          Hi ${escapeHtml(fullName)},
                        </p>
                        <p style="margin: 0 0 16px 0; color: #666666; font-size: 16px; line-height: 1.5;">
                          Your password has been successfully changed. All active sessions have been logged out for security.
                        </p>
                        <p style="margin: 0 0 16px 0; color: #666666; font-size: 16px; line-height: 1.5;">
                          You can now log in with your new password.
                        </p>
                      </td>
                    </tr>
                    
                    <!-- Security notice -->
                    <tr>
                      <td style="padding: 20px 40px;">
                        <div style="background-color: #fff3cd; border-left: 4px solid #ffc107; padding: 16px; border-radius: 4px;">
                          <p style="margin: 0; color: #856404; font-size: 14px; font-weight: 600;">
                            Security Alert
                          </p>
                          <p style="margin: 8px 0 0 0; color: #856404; font-size: 14px; line-height: 1.5;">
                            If you didn't make this change, please contact our support team immediately.
                          </p>
                        </div>
                      </td>
                    </tr>
                    
                    <!-- Footer -->
                    <tr>
                      <td style="padding: 20px 40px; border-top: 1px solid #eeeeee;">
                        <p style="margin: 0; color: #999999; font-size: 12px; line-height: 1.5; text-align: center;">
                          © 2024 Campus Learning Companion. All rights reserved.
                        </p>
                      </td>
                    </tr>
                  </table>
                </td>
              </tr>
            </table>
          </body>
        </html>
      `,
    });

    const sendResult = normalizeSendResult(result);
    if (!sendResult.success) {
      console.error(`[Email] Failed to send password changed notification to ${email}:`, sendResult.error);
      return sendResult;
    }

    // Log success
    console.log(`[Email] Password changed notification sent to ${email} (ID: ${sendResult.messageId})`);

    return sendResult;
  } catch (error) {
    // Log error
    console.error(`[Email] Failed to send password changed notification to ${email}:`, error.message);

    return {
      success: false,
      error: error.message,
    };
  }
}

/**
 * Resend verification email (for unverified accounts).
 *
 * @param {Object} params
 * @param {string} params.email - Recipient email address
 * @param {string} params.fullName - Recipient full name
 * @param {string} params.verificationToken - New verification token
 * @returns {Promise<{ success: boolean, messageId?: string, error?: string }>}
 */
export async function resendVerificationEmail({ email, fullName, verificationToken }) {
  // Reuse the same template as sendVerificationEmail
  return sendVerificationEmail({ email, fullName, verificationToken });
}
