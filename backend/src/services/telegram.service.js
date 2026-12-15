const { supabase } = require('../db/supabase');
require('dotenv').config();

const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const TELEGRAM_API_BASE = `https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}`;

/**
 * Sends OTP to a user's Telegram account via the Bot API.
 * Falls back to console-only logging if telegram_chat_id is not set.
 * @param {string|null} telegramChatId - The user's Telegram chat ID
 * @param {string} otp - The OTP code to send
 */
async function sendOtp(telegramChatId, otp) {
  const cleanChatId = telegramChatId ? String(telegramChatId).trim() : null;
  const messageText = `Your SN Polymers IDBP login code is: \`${otp}\`.\n\n*(Tap/Click the code above to copy it automatically)*\n\nValid for 5 minutes. Do not share this code with anyone.`;

  // Log OTP to terminal in non-production environments only.
  // Never log in production — OTP codes must not appear in cloud logging services.
  if (process.env.NODE_ENV !== 'production') {
    console.log('\n======================================');
    console.log(`[OTP DEBUG] Telegram Chat ID: ${cleanChatId || 'N/A (console fallback)'}`);
    console.log(`[OTP CODE]: ${otp}`);
    console.log('======================================\n');
  }

  if (!cleanChatId) {
    console.log('[OTP SERVICE] No telegram_chat_id set — running in console-only fallback mode.');
    return { success: true, mode: 'console' };
  }

  if (process.env.NODE_ENV === 'test' || process.env.TELEGRAM_MODE === 'disabled') {
    return { success: true, mode: 'console' };
  }

  if (!TELEGRAM_BOT_TOKEN) {
    console.warn('[OTP SERVICE] TELEGRAM_BOT_TOKEN is not set — cannot send via Telegram. Falling back to console.');
    return { success: true, mode: 'console' };
  }

  try {
    // encodeURIComponent is correctly applied to both telegramChatId and messageText.
    // This prevents injection if either contains special URL characters (+, &, =, etc.).
    // Verified: no raw string concatenation without encoding in this URL construction (CQ-10).
    const url = `${TELEGRAM_API_BASE}/sendMessage?chat_id=${encodeURIComponent(cleanChatId)}&text=${encodeURIComponent(messageText)}&parse_mode=Markdown`;
    const response = await fetch(url);
    const data = await response.json();

    if (!data.ok) {
      throw new Error(`Telegram API error: ${data.description || 'Unknown error'}`);
    }

    return { success: true, mode: 'telegram', messageId: data.result?.message_id };
  } catch (error) {
    console.error(`[OTP SERVICE] Telegram sendMessage failed: ${error.message}`);
    console.warn('[OTP SERVICE] Falling back to console-only mode due to delivery failure.');
    return { success: true, mode: 'console' };
  }
}

/**
 * Sends a plain text message to a Telegram chat (used by the bot auto-reply).
 * @param {string|number} chatId
 * @param {string} text
 */
async function sendBotMessage(chatId, text) {
  if (!TELEGRAM_BOT_TOKEN) return;
  const cleanChatId = chatId ? String(chatId).trim() : '';
  try {
    const url = `${TELEGRAM_API_BASE}/sendMessage?chat_id=${encodeURIComponent(cleanChatId)}&text=${encodeURIComponent(text)}&parse_mode=Markdown`;
    const response = await fetch(url);
    const data = await response.json();
    if (!data.ok) {
      console.warn(`[BOT] Failed to send reply to ${cleanChatId}: ${data.description}`);
    }
  } catch (err) {
    console.warn(`[BOT] sendBotMessage error: ${err.message}`);
  }
}

/**
 * Starts a long-polling loop using Telegram getUpdates (timeout=30).
 * Controlled by the TELEGRAM_MODE env variable:
 *   - 'polling'  → runs the long-poll loop (default in development)
 *   - 'webhook'  → does nothing; Telegram delivers updates via HTTP POST instead
 *
 * This function runs indefinitely in the background — call it once on
 * server startup. It uses offset tracking to avoid processing the same
 * update twice.
 */
async function startPolling() {
  if (!TELEGRAM_BOT_TOKEN) {
    console.warn('[BOT] TELEGRAM_BOT_TOKEN not set — Telegram long polling not started.');
    return;
  }

  // Determine effective mode: default to 'webhook' in production, 'polling' in development
  const telegramMode = process.env.TELEGRAM_MODE ||
    (process.env.NODE_ENV === 'production' ? 'webhook' : 'polling');

  if (telegramMode === 'webhook') {
    console.log('[BOT] TELEGRAM_MODE=webhook — long polling skipped. Updates delivered via webhook.');
    return;
  }

  // Delete webhook before starting polling to resolve conflict if webhook is active on the bot
  try {
    console.log('[BOT] Deleting any existing webhook to enable long polling...');
    const deleteUrl = `${TELEGRAM_API_BASE}/deleteWebhook?drop_pending_updates=true`;
    const delRes = await fetch(deleteUrl);
    const delData = await delRes.json();
    if (delData.ok) {
      console.log('[BOT] Active Telegram webhook cleared successfully for long-polling.');
    } else {
      console.warn(`[BOT] Failed to clear Telegram webhook: ${delData.description}`);
    }
  } catch (err) {
    console.warn(`[BOT] Error clearing Telegram webhook: ${err.message}`);
  }

  console.log('[BOT] Telegram long polling started. Waiting for messages from @snpolymers_bot...');

  let offset = 0;
  let conflictLogged = false;

  // Infinite polling loop — runs for the lifetime of the server process
  const poll = async () => {
    try {
      const url = `${TELEGRAM_API_BASE}/getUpdates?timeout=30&offset=${offset}&allowed_updates=${encodeURIComponent(JSON.stringify(['message']))}`;
      const response = await fetch(url);
      const data = await response.json();

      if (!data.ok) {
        const isConflict = data.description && data.description.includes('Conflict');
        if (isConflict) {
          if (!conflictLogged) {
            console.warn(`[BOT] getUpdates error: Conflict (another instance is running). Suppressing further conflict logs.`);
            conflictLogged = true;
          }
        } else {
          console.warn(`[BOT] getUpdates error: ${data.description || 'Unknown error'}`);
          conflictLogged = false;
        }
      } else {
        conflictLogged = false;
        for (const update of data.result) {
          // Advance offset so this update is not processed again
          offset = update.update_id + 1;

          // Call the unified update processor directly to handle start commands and contacts
          await processWebhookUpdate(update);
        }
      }
    } catch (err) {
      // Network errors (e.g., temporary connectivity loss) — log and retry
      console.error(`[BOT] Polling error: ${err.message}. Retrying in 5s...`);
      await new Promise((resolve) => setTimeout(resolve, 5000));
    }

    // Schedule next poll immediately (long-polling keeps the connection alive)
    setImmediate(poll);
  };

  // Kick off the loop
  poll();
}

/**
 * Sends a Telegram message containing a native "Share Contact" button requesting phone link.
 */
async function sendContactRequestKeyboard(chatId, firstName) {
  if (!TELEGRAM_BOT_TOKEN) return;
  try {
    // Use a visually prominent message with arrows pointing to the keyboard button
    const text =
      `👋 Hi *${firstName}*! Welcome to *SN Polymers IDBP*.\n\n` +
      `To securely link your account and receive your login code, tap the button below to share your registered phone number.\n\n` +
      `━━━━━━━━━━━━━━━━━━━\n` +
      `              👇  *TAP THE BUTTON BELOW*  👇`;

    const replyMarkup = {
      keyboard: [[{
        // Emoji-rich button label to catch the eye
        text: "📲  SHARE MY NUMBER  →  Link Account",
        request_contact: true
      }]],
      // resize_keyboard: false renders a taller, more prominent button
      resize_keyboard: false,
      one_time_keyboard: true
    };
    const url = `${TELEGRAM_API_BASE}/sendMessage?chat_id=${encodeURIComponent(chatId)}&text=${encodeURIComponent(text)}&parse_mode=Markdown&reply_markup=${encodeURIComponent(JSON.stringify(replyMarkup))}`;
    const response = await fetch(url);
    const data = await response.json();
    if (!data.ok) {
      console.warn(`[BOT] Failed to send contact keyboard to ${chatId}: ${data.description}`);
    }
  } catch (err) {
    console.warn(`[BOT] sendContactRequestKeyboard error: ${err.message}`);
  }
}

/**
 * Parses and handles a Telegram update payload delivered via webhook.
 */
async function processWebhookUpdate(update) {
  const message = update.message;
  if (!message) return;

  const chatId = message.chat?.id;
  if (!chatId) return;

  const text = message.text;
  const contact = message.contact;

  if (text && text.startsWith('/start')) {
    const firstName = message.from?.first_name || 'there';
    await sendContactRequestKeyboard(chatId, firstName);
    return;
  }

  if (contact) {
    const firstName = contact.first_name || 'there';
    let phone = contact.phone_number;
    if (!phone) return;

    // Accept both 91… and +91… — production rows are stored without leading +
    const { mobileNumberVariants, normalizeMobileNumber } = require('../utils/mobile');
    const displayPhone = normalizeMobileNumber(phone) || phone.trim();
    const variants = mobileNumberVariants(phone);

    try {
      const { data: user, error } = await supabase
        .from('authorised_users')
        .select('*')
        .in('mobile_number', variants)
        .eq('is_active', true)
        .maybeSingle();

      if (error) throw error;

      if (!user) {
        const rejectMsg = `❌ *Access Denied.*\n\nThe phone number *${displayPhone}* is not whitelisted or is inactive in the system.\n\nPlease contact the administrator to whitelist your mobile number first.`;
        await sendBotMessage(chatId, rejectMsg);
        console.log(`[BOT] Rejected connection for unwhitelisted number ${displayPhone} (chat_id: ${chatId})`);
        return;
      }

      // Link account
      const { data: updateData, error: updateError } = await supabase
        .from('authorised_users')
        .update({ telegram_chat_id: String(chatId) })
        .eq('id', user.id)
        .select();

      if (updateError) throw updateError;
      console.log(`[BOT] Database update result:`, updateData);

      const successMsg = `✅ *Account Linked Successfully!*\n\nHello *${user.display_name || firstName}*,\n\nYour Telegram account is now securely linked to the Integrated Digital Business Platform.\n\nYou can close Telegram and return to your web browser to continue logging in.`;

      const replyMarkup = { remove_keyboard: true };
      const url = `${TELEGRAM_API_BASE}/sendMessage?chat_id=${encodeURIComponent(chatId)}&text=${encodeURIComponent(successMsg)}&parse_mode=Markdown&reply_markup=${encodeURIComponent(JSON.stringify(replyMarkup))}`;
      await fetch(url);

      console.log(`[BOT] Linked phone number ${displayPhone} to Chat ID ${chatId} (${user.display_name})`);

    } catch (err) {
      console.error(`[BOT] Error linking contact for chat ${chatId}:`, err);
      const errMsg = `⚠️ An error occurred while linking your account. Please try again.`;
      await sendBotMessage(chatId, errMsg);
    }
    return;
  }

  // Fallback info message
  const fallbackMsg = `💡 *SN Polymers IDBP Bot*\n\nPlease tap the link on the web application login screen to start the setup process.`;
  await sendBotMessage(chatId, fallbackMsg);
}

/**
 * Automatically registers the webhook endpoint with Telegram on server startup.
 * Controlled by the TELEGRAM_MODE env variable:
 *   - 'webhook'  → registers the webhook URL with Telegram (default in production)
 *   - 'polling'  → skips registration; long polling is used instead
 */
async function registerWebhook() {
  // Determine effective mode: default to 'webhook' in production, 'polling' in development
  const telegramMode = process.env.TELEGRAM_MODE ||
    (process.env.NODE_ENV === 'production' ? 'webhook' : 'polling');

  if (telegramMode !== 'webhook') {
    console.log('[BOT] TELEGRAM_MODE=polling — skipping webhook registration.');
    return;
  }

  const WEBHOOK_URL = process.env.WEBHOOK_URL;
  const WEBHOOK_SECRET = process.env.WEBHOOK_SECRET;

  if (!TELEGRAM_BOT_TOKEN) {
    console.warn('[BOT] TELEGRAM_BOT_TOKEN not set — cannot register webhook.');
    return;
  }
  if (!WEBHOOK_URL) {
    console.warn('[BOT] WEBHOOK_URL is not set — cannot register webhook.');
    return;
  }

  try {
    const targetUrl = `${WEBHOOK_URL}/api/v1/telegram-webhook`;
    let setupUrl = `${TELEGRAM_API_BASE}/setWebhook?url=${encodeURIComponent(targetUrl)}`;
    if (WEBHOOK_SECRET) {
      setupUrl += `&secret_token=${encodeURIComponent(WEBHOOK_SECRET)}`;
    }

    const response = await fetch(setupUrl);
    const data = await response.json();
    if (data.ok) {
      console.log(`[BOT] Telegram Webhook registered successfully to: ${targetUrl}`);
    } else {
      console.error(`[BOT] Telegram Webhook registration failed: ${data.description}`);
    }
  } catch (err) {
    console.error(`[BOT] Error registering Telegram webhook: ${err.message}`);
  }
}

/**
 * Escapes special HTML characters to prevent parse_mode=HTML injection errors.
 * @param {string} text
 * @returns {string}
 */
function escapeHtml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

/**
 * Resolves a mobile number to a display name.
 * Falls back to the mobile number if not found or on error.
 * @param {string} mobileNumber
 * @returns {Promise<string>}
 */
async function getDisplayName(mobileNumber) {
  if (!mobileNumber) return 'N/A';
  try {
    const { data, error } = await supabase
      .from('authorised_users')
      .select('display_name')
      .eq('mobile_number', mobileNumber)
      .maybeSingle();
    if (error) {
      console.warn(`[TELEGRAM ALERTS] Failed to resolve display name for ${mobileNumber}: ${error.message}`);
      return mobileNumber;
    }
    return data?.display_name || mobileNumber;
  } catch (err) {
    console.warn(`[TELEGRAM ALERTS] Failed to resolve display name for ${mobileNumber}: ${err.message}`);
    return mobileNumber;
  }
}

/**
 * Retrieves all active users of a given role with a configured Telegram chat ID.
 * Shared by the Accounts HO-approval notifiers (§ below), which need "all HO" /
 * "all Accounts" broadcast recipients in several places.
 * @param {string} role
 * @returns {Promise<Array<{display_name: string, telegram_chat_id: string}>>}
 */
async function getRoleRecipients(role) {
  const { data, error } = await supabase
    .from('authorised_users')
    .select('display_name, telegram_chat_id')
    .eq('role', role)
    .eq('is_active', true)
    .not('telegram_chat_id', 'is', null);

  if (error) {
    console.warn(`[TELEGRAM ALERTS] Failed to retrieve active ${role} users: ${error.message}`);
    return [];
  }
  return (data || []).filter(u => u.telegram_chat_id && u.telegram_chat_id.trim() !== '');
}

/**
 * Sends the same HTML message to a list of recipients, logging per-recipient
 * failures without letting one bad chat ID abort the rest.
 * @param {Array<{display_name: string, telegram_chat_id: string}>} recipients
 * @param {string} messageText
 * @param {string} logLabel - prefix used in warn/error logs (e.g. '[ACCT LEDGER]')
 */
async function broadcastTelegram(recipients, messageText, logLabel) {
  if (!TELEGRAM_BOT_TOKEN) {
    console.warn(`${logLabel} TELEGRAM_BOT_TOKEN is not set.`);
    return;
  }
  if (!recipients || recipients.length === 0) {
    console.warn(`${logLabel} No recipients with a configured Telegram chat ID.`);
    return;
  }
  for (const recipient of recipients) {
    try {
      const url = `${TELEGRAM_API_BASE}/sendMessage?chat_id=${encodeURIComponent(recipient.telegram_chat_id.trim())}&text=${encodeURIComponent(messageText)}&parse_mode=HTML`;
      const response = await fetch(url);
      const data = await response.json();
      if (!data.ok) {
        console.warn(`${logLabel} Failed to send to ${recipient.display_name}: ${data.description}`);
      }
    } catch (err) {
      console.warn(`${logLabel} Failed to send to ${recipient.display_name}: ${err.message}`);
    }
  }
}

/**
 * Retrieves the active mapped ZO user details (display_name, telegram_chat_id) for a given JE user ID.
 * @param {string} jeUserId - The JE's mobile number
 * @returns {Promise<object|null>}
 */
async function getMappedZoForJe(jeUserId) {
  if (!jeUserId) return null;
  try {
    const { data: mapping, error: mapErr } = await supabase
      .from('je_zo_mappings')
      .select('zo_user_id')
      .eq('je_user_id', jeUserId)
      .eq('is_active', true)
      .maybeSingle();

    if (mapErr) {
      console.warn(`[TELEGRAM ALERTS] Error fetching JE-ZO mapping for ${jeUserId}: ${mapErr.message}`);
      return null;
    }

    if (!mapping || !mapping.zo_user_id) {
      console.warn(`[TELEGRAM ALERTS] No active ZO mapping found for JE ${jeUserId}`);
      return null;
    }

    const { data: zoUser, error: zoErr } = await supabase
      .from('authorised_users')
      .select('display_name, telegram_chat_id')
      .eq('mobile_number', mapping.zo_user_id)
      .eq('is_active', true)
      .maybeSingle();

    if (zoErr) {
      console.warn(`[TELEGRAM ALERTS] Error fetching ZO user details for ${mapping.zo_user_id}: ${zoErr.message}`);
      return null;
    }

    return zoUser;
  } catch (err) {
    console.error(`[TELEGRAM ALERTS] getMappedZoForJe failed: ${err.message}`);
    return null;
  }
}

/**
 * Sends a notification to all active ZO users when a new estimate is submitted.
 * @param {object} estimate - The submitted estimate object (enriched with projects_master data if possible)
 */
async function notifyZoEstimateSubmitted(estimate) {
  if (process.env.NODE_ENV === 'test') {
    return;
  }
  try {
    // Fetch mapped ZO or fallback to all active ZO users
    let recipients = [];
    const mappedZo = await getMappedZoForJe(estimate.je_user_id);
    if (mappedZo && mappedZo.telegram_chat_id && mappedZo.telegram_chat_id.trim() !== '') {
      recipients = [mappedZo];
    } else {
      console.warn(`[TELEGRAM ALERTS] Mapped ZO not found or lacks chat ID for JE ${estimate.je_user_id}. Falling back to all ZOs.`);
      const { data: zoUsers, error } = await supabase
        .from('authorised_users')
        .select('display_name, telegram_chat_id')
        .eq('role', 'zo')
        .eq('is_active', true)
        .not('telegram_chat_id', 'is', null);

      if (error) {
        console.warn(`[TELEGRAM ALERTS] Failed to retrieve active ZO users: ${error.message}`);
        return;
      }
      recipients = (zoUsers || []).filter(u => u.telegram_chat_id && u.telegram_chat_id.trim() !== '');
    }

    if (recipients.length === 0) {
      console.warn(
        `[TELEGRAM ALERTS] No active ZO users configured with Telegram chat IDs for estimate submission notification. ` +
        `Estimate: ${estimate?.estimate_id || 'N/A'}, Work Order: ${estimate?.work_order_no || 'N/A'}`
      );
      return;
    }

    if (!TELEGRAM_BOT_TOKEN) {
      console.warn(
        `[TELEGRAM ALERTS] TELEGRAM_BOT_TOKEN is not set. Silent console fallback. ` +
        `Estimate ID: ${estimate?.estimate_id}, Work Order: ${estimate?.work_order_no}`
      );
      return;
    }

    const estimateNo = escapeHtml(estimate.estimate_no || 'N/A');
    const amount = Number(estimate.estimate_amount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const workOrder = escapeHtml(estimate.work_order_no || 'N/A');
    const siteDetails = escapeHtml(estimate.projects_master?.site_details || 'N/A');
    const jeName = await getDisplayName(estimate.je_user_id);
    const jeUserId = escapeHtml(jeName);

    const messageText =
      `📝 <b>New Estimate Submitted</b>\n\n` +
      `<b>Estimate No:</b> ${estimateNo}\n` +
      `<b>Work Order:</b> ${workOrder}\n` +
      `<b>Site Details:</b> ${siteDetails}\n` +
      `<b>Amount:</b> ₹${amount}\n` +
      `<b>Submitted By:</b> ${jeUserId}\n\n` +
      `Please review this estimate on the IDBP dashboard.`;

    for (const recipient of recipients) {
      try {
        const url = `${TELEGRAM_API_BASE}/sendMessage?chat_id=${encodeURIComponent(recipient.telegram_chat_id.trim())}&text=${encodeURIComponent(messageText)}&parse_mode=HTML`;
        const response = await fetch(url);
        const data = await response.json();
        if (!data.ok) {
          console.warn(`[TELEGRAM ALERTS] Failed to send message to ${recipient.display_name} (${recipient.telegram_chat_id.trim()}): ${data.description}`);
        } else {
          console.log(`[TELEGRAM ALERTS] Notification sent to ${recipient.display_name}`);
        }
      } catch (err) {
        console.warn(`[TELEGRAM ALERTS] Failed to send message to ${recipient.display_name}: ${err.message}`);
      }
    }
  } catch (error) {
    console.error(`[TELEGRAM ALERTS] notifyZoEstimateSubmitted failed: ${error.message}`);
  }
}

async function notifyHoEstimateApproved(estimate) {
  if (process.env.NODE_ENV === 'test') {
    return;
  }
  try {
    // 1. Fetch active HO users with non-null chat IDs:
    const { data: hoUsers, error } = await supabase
      .from('authorised_users')
      .select('display_name, telegram_chat_id')
      .eq('role', 'ho')
      .eq('is_active', true)
      .not('telegram_chat_id', 'is', null);

    if (error) {
      console.warn(`[TELEGRAM ALERTS] Failed to retrieve active HO users: ${error.message}`);
      return;
    }

    // 2. Filter list in JS to ensure clean values (excluding empty strings and whitespace):
    const recipients = (hoUsers || []).filter(u => u.telegram_chat_id && u.telegram_chat_id.trim() !== '');

    if (recipients.length === 0) {
      console.warn(
        `[TELEGRAM ALERTS] No active HO users configured with Telegram chat IDs for estimate approval notification. ` +
        `Estimate: ${estimate?.estimate_id || 'N/A'}, Work Order: ${estimate?.work_order_no || 'N/A'}`
      );
      return;
    }

    if (!TELEGRAM_BOT_TOKEN) {
      console.warn(
        `[TELEGRAM ALERTS] TELEGRAM_BOT_TOKEN is not set. Silent console fallback. ` +
        `Estimate ID: ${estimate?.estimate_id}, Work Order: ${estimate?.work_order_no}`
      );
      return;
    }

    const estimateNo = escapeHtml(estimate.estimate_no || 'N/A');
    const amount = Number(estimate.estimate_amount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const workOrder = escapeHtml(estimate.work_order_no || 'N/A');
    const siteDetails = escapeHtml(estimate.projects_master?.site_details || 'N/A');
    const zoName = await getDisplayName(estimate.zo_approved_by);
    const zoApprovedBy = escapeHtml(zoName);

    const messageText =
      `<b>Cost Estimate Approved by ZO</b>\n\n` +
      `<b>Estimate No:</b> ${estimateNo}\n` +
      `<b>Work Order:</b> ${workOrder}\n` +
      `<b>Site Details:</b> ${siteDetails}\n` +
      `<b>Approved Zonal Amount:</b> ₹${amount}\n` +
      `<b>Approved By ZO:</b> ${zoApprovedBy}\n\n` +
      `Please review and finalize this estimate on the IDBP dashboard.`;

    for (const recipient of recipients) {
      try {
        const url = `${TELEGRAM_API_BASE}/sendMessage?chat_id=${encodeURIComponent(recipient.telegram_chat_id.trim())}&text=${encodeURIComponent(messageText)}&parse_mode=HTML`;
        const response = await fetch(url);
        const data = await response.json();
        if (!data.ok) {
          console.warn(`[TELEGRAM ALERTS] Failed to send message to ${recipient.display_name} (${recipient.telegram_chat_id.trim()}): ${data.description}`);
        } else {
          console.log(`[TELEGRAM ALERTS] Notification sent to ${recipient.display_name}`);
        }
      } catch (err) {
        console.warn(`[TELEGRAM ALERTS] Failed to send message to ${recipient.display_name}: ${err.message}`);
      }
    }
  } catch (error) {
    console.error(`[TELEGRAM ALERTS] notifyHoEstimateApproved failed: ${error.message}`);
  }
}

async function notifyZoFundRequestApproved(originalRequest, updatedRequest) {
  if (process.env.NODE_ENV === 'test') {
    return;
  }
  try {
    const { data: zoUser, error } = await supabase
      .from('authorised_users')
      .select('display_name, telegram_chat_id')
      .eq('mobile_number', originalRequest.zo_user_id)
      .maybeSingle();

    if (error) {
      console.warn(`[FUND REQUEST] Failed to fetch ZO user for notification: ${error.message}`);
      return;
    }

    if (!zoUser || !zoUser.telegram_chat_id || zoUser.telegram_chat_id.trim() === '') {
      console.warn(
        `[FUND REQUEST] ZO user ${originalRequest.zo_user_id} has no Telegram chat ID configured. ` +
        `Fund Request: ${originalRequest.fund_request_id}, FR No: ${originalRequest.zo_fr_no}`
      );
    }

    const activeToken = process.env.TELEGRAM_BOT_TOKEN;
    if (!activeToken) {
      console.warn(
        `[FUND REQUEST] TELEGRAM_BOT_TOKEN not set. Cannot notify ZO for FR: ${originalRequest.zo_fr_no}`
      );
      return;
    }

    const recipients = [];
    if (zoUser && zoUser.telegram_chat_id && zoUser.telegram_chat_id.trim() !== '') {
      recipients.push(zoUser);
    }

    // Now query active HO users
    const { data: hoUsers, error: hoErr } = await supabase
      .from('authorised_users')
      .select('display_name, telegram_chat_id')
      .eq('role', 'ho')
      .eq('is_active', true)
      .not('telegram_chat_id', 'is', null);

    if (hoErr) {
      console.warn(`[FUND REQUEST] Failed to retrieve HO users:`, hoErr);
    } else if (hoUsers) {
      for (const ho of hoUsers) {
        if (ho.telegram_chat_id && ho.telegram_chat_id.trim() !== '' && ho.telegram_chat_id !== zoUser?.telegram_chat_id) {
          recipients.push(ho);
        }
      }
    }

    if (recipients.length === 0) {
      console.warn(
        `[FUND REQUEST] No active ZO/HO users configured with Telegram chat IDs for fund request approval notification. ` +
        `FR No: ${originalRequest?.zo_fr_no || 'N/A'}`
      );
      return;
    }

    const approvedAmount = Number(updatedRequest.approve_ho_amount);
    const requestedAmount = Number(originalRequest.zo_fr_amount);
    const account = escapeHtml(updatedRequest.transfer_from_account || 'N/A');

    const frNoClean = escapeHtml(originalRequest.zo_fr_no || 'N/A');
    const remarksClean = escapeHtml(updatedRequest.ho_remarks || 'None');

    // Fetch ZO requester name
    const zoRequesterName = zoUser?.display_name || originalRequest.zo_user_id || 'N/A';

    // Fetch HO actor name
    const { data: hoActor } = await supabase
      .from('authorised_users')
      .select('display_name')
      .eq('mobile_number', updatedRequest.approve_ho_user_id)
      .maybeSingle();
    const hoActorName = hoActor?.display_name || updatedRequest.approve_ho_user_id || 'N/A';

    const messageText =
      `✅ <b>Fund Request Approved by HO</b>\n\n` +
      `<b>Fund Request No:</b> ${frNoClean}\n` +
      `<b>Requested By ZO:</b> ${escapeHtml(zoRequesterName)}\n` +
      `<b>Requested Amount:</b> ₹${requestedAmount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}\n` +
      `<b>Approved Amount:</b> ₹${approvedAmount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}\n` +
      `<b>Approved By HO:</b> ${escapeHtml(hoActorName)}\n` +
      `<b>Transfer Account:</b> ${account}\n` +
      `<b>HO Remarks:</b> ${remarksClean}\n\n` +
      `The fund request has been approved. Funds will be transferred from the <b>${account}</b> account.`;

    const apiBase = `https://api.telegram.org/bot${activeToken}`;
    for (const recipient of recipients) {
      try {
        const url = `${apiBase}/sendMessage?chat_id=${encodeURIComponent(recipient.telegram_chat_id.trim())}&text=${encodeURIComponent(messageText)}&parse_mode=HTML`;
        const response = await fetch(url);
        const data = await response.json();
        if (!data.ok) {
          console.warn(
            `[FUND REQUEST] Telegram notification failed for ${recipient.display_name}: ${data.description}`
          );
        } else {
          console.log(`[FUND REQUEST] Approval notification sent to ${recipient.display_name}`);
        }
      } catch (err) {
        console.warn(`[FUND REQUEST] Failed to send message to ${recipient.display_name}: ${err.message}`);
      }
    }
  } catch (error) {
    console.error(`[FUND REQUEST] notifyZoFundRequestApproved failed: ${error.message}`);
  }
}

async function notifyJeRevisionRequested(estimate, revisionLog) {
  if (process.env.NODE_ENV === 'test') {
    return;
  }
  try {
    const { data: jeUser, error: jeError } = await supabase
      .from('authorised_users')
      .select('display_name, telegram_chat_id')
      .eq('mobile_number', estimate.created_by)
      .eq('is_active', true)
      .maybeSingle();

    if (jeError) {
      console.warn(`[TELEGRAM ALERTS] Failed to retrieve JE user: ${jeError.message}`);
      return;
    }

    if (!jeUser || !jeUser.telegram_chat_id || jeUser.telegram_chat_id.trim() === '') {
      console.warn(
        `[TELEGRAM ALERTS] JE user ${estimate.created_by} has no active Telegram chat ID configured.`
      );
      return;
    }

    if (!TELEGRAM_BOT_TOKEN) {
      console.warn(`[TELEGRAM ALERTS] TELEGRAM_BOT_TOKEN is not set.`);
      return;
    }

    // Fetch line items details
    const { data: items, error: itemsError } = await supabase
      .from('project_cost_estimate_items')
      .select('zo_office_approve, ho_office_approve')
      .eq('estimate_id', estimate.estimate_id);

    if (itemsError) {
      console.warn(`[TELEGRAM ALERTS] Failed to retrieve line items: ${itemsError.message}`);
      return;
    }

    const totalRows = items ? items.length : 0;
    const stage = revisionLog.stage;
    const approveField = stage === 'ZO' ? 'zo_office_approve' : 'ho_office_approve';
    const notApprovedRows = items ? items.filter(item => item[approveField] === 'Not Approve').length : 0;

    const requestedByMob = revisionLog.requested_by;
    const { resolveDisplayNames } = require('../controllers/estimates.helpers');
    const userMap = await resolveDisplayNames([requestedByMob]);
    const requestedByName = userMap[requestedByMob] || requestedByMob || 'N/A';

    const estimateNo = escapeHtml(estimate.estimate_no || 'N/A');
    const workOrder = escapeHtml(estimate.work_order_no || 'N/A');
    const siteDetails = escapeHtml(estimate.projects_master?.site_details || 'N/A');

    const isReopened = revisionLog.revision_deadline && revisionLog.revision_deadline.startsWith('9999-12-31');
    const titleText = isReopened
      ? `🔄 <b>Estimate Reopened (HO)</b>`
      : `⚠️ <b>Estimate Revision Requested (${stage})</b>`;

    const deadlineLine = isReopened
      ? `<b>Deadline:</b> No Deadline (IST)\n`
      : `<b>Deadline:</b> ${new Date(revisionLog.revision_deadline).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} (IST)\n`;

    const messageText =
      `${titleText}\n\n` +
      `<b>Estimate No:</b> ${estimateNo}\n` +
      `<b>Work Order:</b> ${workOrder}\n` +
      `<b>Site Details:</b> ${siteDetails}\n` +
      `<b>Revision Cycle:</b> ${revisionLog.revision_cycle}\n` +
      `<b>Requested By:</b> ${escapeHtml(requestedByName)}\n` +
      `<b>Unapproved Rows:</b> ${notApprovedRows} out of ${totalRows} rows not approved\n` +
      deadlineLine + '\n' +
      `Please review the remarks and resubmit the revised estimate on the IDBP dashboard.`;

    const url = `${TELEGRAM_API_BASE}/sendMessage?chat_id=${encodeURIComponent(jeUser.telegram_chat_id.trim())}&text=${encodeURIComponent(messageText)}&parse_mode=HTML`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    let response;
    try {
      response = await fetch(url, { signal: controller.signal });
    } finally {
      clearTimeout(timeout);
    }
    const data = await response.json();
    if (!data.ok) {
      console.warn(`[TELEGRAM ALERTS] Failed to send message to JE ${jeUser.display_name} (${jeUser.telegram_chat_id.trim()}): ${data.description}`);
    } else {
      console.log(`[TELEGRAM ALERTS] Revision request notification sent to JE ${jeUser.display_name}`);
    }
  } catch (error) {
    console.error(`[TELEGRAM ALERTS] notifyJeRevisionRequested failed: ${error.message}`);
  }
}

async function notifyAccountsFundRequestSubmitted(fundRequest) {
  if (process.env.NODE_ENV === 'test') {
    return;
  }
  try {
    const { data: accountsUsers, error } = await supabase
      .from('authorised_users')
      .select('display_name, telegram_chat_id')
      .eq('role', 'accounts')
      .eq('is_active', true)
      .not('telegram_chat_id', 'is', null);

    if (error) {
      console.warn(`[TELEGRAM ALERTS] Failed to retrieve active Accounts users for fund request notification: ${error.message}`);
      return;
    }

    const recipients = (accountsUsers || []).filter(u => u.telegram_chat_id && u.telegram_chat_id.trim() !== '');
    if (recipients.length === 0) {
      console.warn(
        `[TELEGRAM ALERTS] No active Accounts users configured with Telegram chat IDs for fund request submission. ` +
        `Fund Request No: ${fundRequest?.zo_fr_no || 'N/A'}`
      );
      return;
    }

    if (!TELEGRAM_BOT_TOKEN) {
      console.warn(`[TELEGRAM ALERTS] TELEGRAM_BOT_TOKEN not set.`);
      return;
    }

    const { data: zoUser } = await supabase
      .from('authorised_users')
      .select('display_name')
      .eq('mobile_number', fundRequest.zo_user_id)
      .maybeSingle();
    const zoName = zoUser?.display_name || fundRequest.zo_user_id || 'N/A';

    const frNo = escapeHtml(fundRequest.zo_fr_no || 'N/A');
    const amount = Number(fundRequest.zo_fr_amount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const remarks = escapeHtml(fundRequest.zo_remarks || 'None');

    const messageText =
      `📥 <b>New Fund Request Submitted</b>\n\n` +
      `<b>Fund Request No:</b> ${frNo}\n` +
      `<b>Requested Amount:</b> ₹${amount}\n` +
      `<b>Submitted By:</b> ${escapeHtml(zoName)}\n` +
      `<b>Remarks:</b> ${remarks}\n\n` +
      `Please review this fund request on the IDBP dashboard.`;

    for (const recipient of recipients) {
      try {
        const url = `${TELEGRAM_API_BASE}/sendMessage?chat_id=${encodeURIComponent(recipient.telegram_chat_id.trim())}&text=${encodeURIComponent(messageText)}&parse_mode=HTML`;
        const response = await fetch(url);
        const data = await response.json();
        if (!data.ok) {
          console.warn(`[TELEGRAM ALERTS] Failed to send fund request notification to ${recipient.display_name}: ${data.description}`);
        }
      } catch (err) {
        console.warn(`[TELEGRAM ALERTS] Failed to send fund request notification to ${recipient.display_name}: ${err.message}`);
      }
    }
  } catch (error) {
    console.error(`[TELEGRAM ALERTS] notifyAccountsFundRequestSubmitted failed: ${error.message}`);
  }
}

async function notifyZoFundRequestHeld(originalRequest, updatedRequest) {
  if (process.env.NODE_ENV === 'test') {
    return;
  }
  try {
    const { data: zoUser, error } = await supabase
      .from('authorised_users')
      .select('display_name, telegram_chat_id')
      .eq('mobile_number', originalRequest.zo_user_id)
      .maybeSingle();

    if (error) {
      console.warn(`[FUND REQUEST] Failed to fetch ZO user for notification: ${error.message}`);
      return;
    }

    if (!zoUser || !zoUser.telegram_chat_id || zoUser.telegram_chat_id.trim() === '') {
      console.warn(
        `[FUND REQUEST] ZO user ${originalRequest.zo_user_id} has no Telegram chat ID configured for hold notification.`
      );
      return;
    }

    if (!TELEGRAM_BOT_TOKEN) {
      console.warn(`[FUND REQUEST] TELEGRAM_BOT_TOKEN not set.`);
      return;
    }

    // Fetch HO actor name
    const { data: hoActor } = await supabase
      .from('authorised_users')
      .select('display_name')
      .eq('mobile_number', updatedRequest.approve_ho_user_id)
      .maybeSingle();
    const hoActorName = hoActor?.display_name || updatedRequest.approve_ho_user_id || 'N/A';

    const requestedAmount = Number(originalRequest.zo_fr_amount);
    const frNoClean = escapeHtml(originalRequest.zo_fr_no || 'N/A');
    const remarksClean = escapeHtml(updatedRequest.ho_remarks || 'None');

    const messageText =
      `⚠️ <b>Fund Request Placed on Hold</b>\n\n` +
      `<b>Fund Request No:</b> ${frNoClean}\n` +
      `<b>Requested Amount:</b> ₹${requestedAmount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}\n` +
      `<b>Action By HO:</b> ${escapeHtml(hoActorName)}\n` +
      `<b>HO Remarks:</b> ${remarksClean}\n\n` +
      `Your fund request has been placed on hold. Please check the dashboard for details.`;

    const url = `${TELEGRAM_API_BASE}/sendMessage?chat_id=${encodeURIComponent(zoUser.telegram_chat_id.trim())}&text=${encodeURIComponent(messageText)}&parse_mode=HTML`;
    const response = await fetch(url);
    const data = await response.json();

    if (!data.ok) {
      console.warn(`[FUND REQUEST] Telegram hold notification failed for ${zoUser.display_name}: ${data.description}`);
    } else {
      console.log(`[FUND REQUEST] Hold notification sent to ${zoUser.display_name}`);
    }
  } catch (error) {
    console.error(`[FUND REQUEST] notifyZoFundRequestHeld failed: ${error.message}`);
  }
}

async function notifyZoRequisitionSubmitted(requisition) {
  if (process.env.NODE_ENV === 'test') {
    return;
  }
  try {
    // Fetch mapped ZO or fallback to all active ZO users
    let recipients = [];
    const mappedZo = await getMappedZoForJe(requisition.requester_user_id);
    if (mappedZo && mappedZo.telegram_chat_id && mappedZo.telegram_chat_id.trim() !== '') {
      recipients = [mappedZo];
    } else {
      console.warn(`[TELEGRAM ALERTS] Mapped ZO not found or lacks chat ID for JE ${requisition.requester_user_id}. Falling back to all ZOs.`);
      const { data: zoUsers, error } = await supabase
        .from('authorised_users')
        .select('display_name, telegram_chat_id')
        .eq('role', 'zo')
        .eq('is_active', true)
        .not('telegram_chat_id', 'is', null);

      if (error) {
        console.warn(`[TELEGRAM ALERTS] Failed to retrieve active ZO users for requisition: ${error.message}`);
        return;
      }
      recipients = (zoUsers || []).filter(u => u.telegram_chat_id && u.telegram_chat_id.trim() !== '');
    }

    if (recipients.length === 0) {
      console.warn(
        `[TELEGRAM ALERTS] No active ZO users configured with Telegram chat IDs for requisition submission. ` +
        `Requisition No: ${requisition?.requisition_no || 'N/A'}`
      );
      return;
    }

    if (!TELEGRAM_BOT_TOKEN) {
      console.warn(`[TELEGRAM ALERTS] TELEGRAM_BOT_TOKEN is not set.`);
      return;
    }

    const { data: jeUser } = await supabase
      .from('authorised_users')
      .select('display_name')
      .eq('mobile_number', requisition.requester_user_id)
      .maybeSingle();
    const jeName = jeUser?.display_name || requisition.requester_user_id || 'N/A';

    const reqNo = escapeHtml(requisition.requisition_no || 'N/A');
    const workOrder = escapeHtml(requisition.work_order_no || 'N/A');
    const siteDetails = escapeHtml(requisition.site_details || 'N/A');
    const materialHead = escapeHtml(requisition.material_main_head || 'N/A');
    const amount = Number(requisition.requisition_amount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const remarks = escapeHtml(requisition.expen_head_remarks || 'None');

    const messageText =
      `📥 <b>New Payment Requisition Submitted</b>\n\n` +
      `<b>Requisition No:</b> ${reqNo}\n` +
      `<b>Work Order:</b> ${workOrder}\n` +
      `<b>Site Details:</b> ${siteDetails}\n` +
      `<b>Material Head:</b> ${materialHead}\n` +
      `<b>Amount:</b> ₹${amount}\n` +
      `<b>Submitted By:</b> ${escapeHtml(jeName)}\n` +
      `<b>Remarks:</b> ${remarks}\n\n` +
      `Please review this requisition on the IDBP dashboard.`;

    for (const recipient of recipients) {
      try {
        const url = `${TELEGRAM_API_BASE}/sendMessage?chat_id=${encodeURIComponent(recipient.telegram_chat_id)}&text=${encodeURIComponent(messageText)}&parse_mode=HTML`;
        const response = await fetch(url);
        const data = await response.json();
        if (!data.ok) {
          console.warn(`[TELEGRAM ALERTS] Failed to send requisition notification to ${recipient.display_name}: ${data.description}`);
        }
      } catch (err) {
        console.warn(`[TELEGRAM ALERTS] Failed to send requisition notification to ${recipient.display_name}: ${err.message}`);
      }
    }
  } catch (error) {
    console.error(`[TELEGRAM ALERTS] notifyZoRequisitionSubmitted failed: ${error.message}`);
  }
}

async function notifyHoRequisitionSubmitted(requisition) {
  if (process.env.NODE_ENV === 'test') {
    return;
  }
  try {
    const { data: hoUsers, error } = await supabase
      .from('authorised_users')
      .select('display_name, telegram_chat_id')
      .eq('role', 'ho')
      .eq('is_active', true)
      .not('telegram_chat_id', 'is', null);

    if (error) {
      console.warn(`[TELEGRAM ALERTS] Failed to retrieve active HO users for requisition: ${error.message}`);
      return;
    }

    const recipients = (hoUsers || []).filter(u => u.telegram_chat_id && u.telegram_chat_id.trim() !== '');
    if (recipients.length === 0) {
      console.warn(
        `[TELEGRAM ALERTS] No active HO users configured with Telegram chat IDs for requisition submission. ` +
        `Requisition No: ${requisition?.requisition_no || 'N/A'}`
      );
      return;
    }

    if (!TELEGRAM_BOT_TOKEN) {
      console.warn(`[TELEGRAM ALERTS] TELEGRAM_BOT_TOKEN is not set.`);
      return;
    }

    const { data: jeUser } = await supabase
      .from('authorised_users')
      .select('display_name')
      .eq('mobile_number', requisition.requester_user_id)
      .maybeSingle();
    const jeName = jeUser?.display_name || requisition.requester_user_id || 'N/A';

    const reqNo = escapeHtml(requisition.requisition_no || 'N/A');
    const workOrder = escapeHtml(requisition.work_order_no || 'N/A');
    const siteDetails = escapeHtml(requisition.site_details || 'N/A');
    const materialHead = escapeHtml(requisition.material_main_head || 'N/A');
    const amount = Number(requisition.requisition_amount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const remarks = escapeHtml(requisition.expen_head_remarks || 'None');

    const messageText =
      `📥 <b>New Payment Requisition Submitted</b>\n\n` +
      `<b>Requisition No:</b> ${reqNo}\n` +
      `<b>Work Order:</b> ${workOrder}\n` +
      `<b>Site Details:</b> ${siteDetails}\n` +
      `<b>Material Head:</b> ${materialHead}\n` +
      `<b>Amount:</b> ₹${amount}\n` +
      `<b>Submitted By:</b> ${escapeHtml(jeName)}\n` +
      `<b>Remarks:</b> ${remarks}\n\n` +
      `Please review this requisition on the IDBP dashboard.`;

    for (const recipient of recipients) {
      try {
        const url = `${TELEGRAM_API_BASE}/sendMessage?chat_id=${encodeURIComponent(recipient.telegram_chat_id.trim())}&text=${encodeURIComponent(messageText)}&parse_mode=HTML`;
        const response = await fetch(url);
        const data = await response.json();
        if (!data.ok) {
          console.warn(`[TELEGRAM ALERTS] Failed to send requisition notification to ${recipient.display_name}: ${data.description}`);
        }
      } catch (err) {
        console.warn(`[TELEGRAM ALERTS] Failed to send requisition notification to ${recipient.display_name}: ${err.message}`);
      }
    }
  } catch (error) {
    console.error(`[TELEGRAM ALERTS] notifyHoRequisitionSubmitted failed: ${error.message}`);
  }
}

async function notifyJeRequisitionActed(originalRequisition, updatedRequisition) {
  if (process.env.NODE_ENV === 'test') {
    return;
  }
  try {
    const { data: jeUser, error } = await supabase
      .from('authorised_users')
      .select('display_name, telegram_chat_id')
      .eq('mobile_number', originalRequisition.requester_user_id)
      .maybeSingle();

    if (error) {
      console.warn(`[TELEGRAM ALERTS] Failed to fetch JE user for requisition notification: ${error.message}`);
      return;
    }

    if (!jeUser || !jeUser.telegram_chat_id || jeUser.telegram_chat_id.trim() === '') {
      console.warn(
        `[TELEGRAM ALERTS] JE user ${originalRequisition.requester_user_id} has no Telegram chat ID configured.`
      );
      return;
    }

    if (!TELEGRAM_BOT_TOKEN) {
      console.warn(`[TELEGRAM ALERTS] TELEGRAM_BOT_TOKEN is not set.`);
      return;
    }

    // Fetch actor's display name
    const { data: actorUser } = await supabase
      .from('authorised_users')
      .select('display_name, role')
      .eq('mobile_number', updatedRequisition.approved_user_id)
      .maybeSingle();
    const actorName = actorUser?.display_name || updatedRequisition.approved_user_id || 'N/A';
    const actorRole = (actorUser?.role || 'Authority').toUpperCase();

    const action = updatedRequisition.requisition_status;
    const reqNo = escapeHtml(originalRequisition.requisition_no || 'N/A');
    const workOrder = escapeHtml(originalRequisition.work_order_no || 'N/A');
    const requestedAmount = Number(originalRequisition.requisition_amount).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const remarks = escapeHtml(updatedRequisition.remarks_approved_authority || 'None');

    let messageText = '';
    if (action === 'Approved') {
      const approvedAmount = Number(updatedRequisition.approved_amount).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      messageText =
        `✅ <b>Payment Requisition Approved by ${actorRole}</b>\n\n` +
        `<b>Requisition No:</b> ${reqNo}\n` +
        `<b>Work Order:</b> ${workOrder}\n` +
        `<b>Requested Amount:</b> ₹${requestedAmount}\n` +
        `<b>Approved Amount:</b> ₹${approvedAmount}\n` +
        `<b>Action By:</b> ${escapeHtml(actorName)} (${actorRole})\n` +
        `<b>Remarks:</b> ${remarks}\n\n` +
        `Your payment requisition has been approved.`;
    } else if (action === 'Hold') {
      messageText =
        `⚠️ <b>Payment Requisition Placed on Hold by ${actorRole}</b>\n\n` +
        `<b>Requisition No:</b> ${reqNo}\n` +
        `<b>Work Order:</b> ${workOrder}\n` +
        `<b>Requested Amount:</b> ₹${requestedAmount}\n` +
        `<b>Action By:</b> ${escapeHtml(actorName)} (${actorRole})\n` +
        `<b>Remarks:</b> ${remarks}\n\n` +
        `Your payment requisition has been placed on hold. Please check the dashboard for details.`;
    } else {
      messageText =
        `🔔 <b>Payment Requisition Status Updated by ${actorRole}</b>\n\n` +
        `<b>Requisition No:</b> ${reqNo}\n` +
        `<b>Work Order:</b> ${workOrder}\n` +
        `<b>New Status:</b> ${action}\n` +
        `<b>Action By:</b> ${escapeHtml(actorName)} (${actorRole})\n` +
        `<b>Remarks:</b> ${remarks}`;
    }

    const url = `${TELEGRAM_API_BASE}/sendMessage?chat_id=${encodeURIComponent(jeUser.telegram_chat_id.trim())}&text=${encodeURIComponent(messageText)}&parse_mode=HTML`;
    const response = await fetch(url);
    const data = await response.json();

    if (!data.ok) {
      console.warn(`[TELEGRAM ALERTS] Telegram notification failed for ${jeUser.display_name}: ${data.description}`);
    } else {
      console.log(`[TELEGRAM ALERTS] Requisition notification sent to ${jeUser.display_name}`);
    }
  } catch (error) {
    console.error(`[TELEGRAM ALERTS] notifyJeRequisitionActed failed: ${error.message}`);
  }
}

async function notifyZoAndHoRequisitionActed(originalRequisition, updatedRequisition) {
  if (process.env.NODE_ENV === 'test') {
    return;
  }
  try {
    // Fetch mapped ZO or fallback to all active ZO users
    let zoRecipients = [];
    const mappedZo = await getMappedZoForJe(originalRequisition.requester_user_id);
    if (mappedZo && mappedZo.telegram_chat_id && mappedZo.telegram_chat_id.trim() !== '') {
      zoRecipients = [mappedZo];
    } else {
      console.warn(`[TELEGRAM ALERTS] Mapped ZO not found or lacks chat ID for JE ${originalRequisition.requester_user_id}. Falling back to all ZOs.`);
      const { data: zoUsers, error: zoErr } = await supabase
        .from('authorised_users')
        .select('display_name, telegram_chat_id')
        .eq('role', 'zo')
        .eq('is_active', true)
        .not('telegram_chat_id', 'is', null);
      if (zoErr) {
        console.warn(`[TELEGRAM ALERTS] Failed to retrieve active ZO users: ${zoErr.message}`);
      } else {
        zoRecipients = (zoUsers || []).filter(u => u.telegram_chat_id && u.telegram_chat_id.trim() !== '');
      }
    }

    const { data: hoUsers, error: hoErr } = await supabase
      .from('authorised_users')
      .select('display_name, telegram_chat_id')
      .eq('role', 'ho')
      .eq('is_active', true)
      .not('telegram_chat_id', 'is', null);

    if (hoErr) {
      console.warn(`[TELEGRAM ALERTS] Failed to retrieve HO users for requisition action:`, hoErr);
    }

    const combined = [...zoRecipients, ...(hoUsers || [])];
    const seen = new Set();
    const recipients = [];
    for (const r of combined) {
      if (r.telegram_chat_id && r.telegram_chat_id.trim() !== '' && !seen.has(r.telegram_chat_id)) {
        seen.add(r.telegram_chat_id);
        recipients.push(r);
      }
    }

    if (recipients.length === 0) {
      console.warn(
        `[TELEGRAM ALERTS] No active ZO/HO users configured with Telegram chat IDs for requisition action notification. ` +
        `Requisition No: ${originalRequisition?.requisition_no || 'N/A'}`
      );
      return;
    }

    if (!TELEGRAM_BOT_TOKEN) {
      console.warn(`[TELEGRAM ALERTS] TELEGRAM_BOT_TOKEN is not set.`);
      return;
    }

    // Fetch actor's display name and role
    const { data: actorUser } = await supabase
      .from('authorised_users')
      .select('display_name, role')
      .eq('mobile_number', updatedRequisition.approved_user_id)
      .maybeSingle();
    const actorName = actorUser?.display_name || updatedRequisition.approved_user_id || 'N/A';
    const actorRole = (actorUser?.role || 'Authority').toUpperCase();

    const action = updatedRequisition.requisition_status;
    const reqNo = escapeHtml(originalRequisition.requisition_no || 'N/A');
    const workOrder = escapeHtml(originalRequisition.work_order_no || 'N/A');
    const requestedAmount = Number(originalRequisition.requisition_amount).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const remarks = escapeHtml(updatedRequisition.remarks_approved_authority || 'None');

    let messageText = '';
    if (action === 'Approved') {
      const approvedAmount = Number(updatedRequisition.approved_amount).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      messageText =
        `✅ <b>Payment Requisition Approved by ${actorRole}</b>\n\n` +
        `<b>Requisition No:</b> ${reqNo}\n` +
        `<b>Work Order:</b> ${workOrder}\n` +
        `<b>Requested Amount:</b> ₹${requestedAmount}\n` +
        `<b>Approved Amount:</b> ₹${approvedAmount}\n` +
        `<b>Action By:</b> ${escapeHtml(actorName)} (${actorRole})\n` +
        `<b>Remarks:</b> ${remarks}`;
    } else if (action === 'Hold') {
      messageText =
        `⚠️ <b>Payment Requisition Placed on Hold by ${actorRole}</b>\n\n` +
        `<b>Requisition No:</b> ${reqNo}\n` +
        `<b>Work Order:</b> ${workOrder}\n` +
        `<b>Requested Amount:</b> ₹${requestedAmount}\n` +
        `<b>Action By:</b> ${escapeHtml(actorName)} (${actorRole})\n` +
        `<b>Remarks:</b> ${remarks}`;
    } else {
      messageText =
        `🔔 <b>Payment Requisition Status Updated by ${actorRole}</b>\n\n` +
        `<b>Requisition No:</b> ${reqNo}\n` +
        `<b>Work Order:</b> ${workOrder}\n` +
        `<b>New Status:</b> ${action}\n` +
        `<b>Action By:</b> ${escapeHtml(actorName)} (${actorRole})\n` +
        `<b>Remarks:</b> ${remarks}`;
    }

    for (const recipient of recipients) {
      try {
        const url = `${TELEGRAM_API_BASE}/sendMessage?chat_id=${encodeURIComponent(recipient.telegram_chat_id.trim())}&text=${encodeURIComponent(messageText)}&parse_mode=HTML`;
        const response = await fetch(url);
        const data = await response.json();
        if (!data.ok) {
          console.warn(`[TELEGRAM ALERTS] Failed to send requisition action notification to ${recipient.display_name}: ${data.description}`);
        }
      } catch (err) {
        console.warn(`[TELEGRAM ALERTS] Failed to send requisition action notification to ${recipient.display_name}: ${err.message}`);
      }
    }
  } catch (error) {
    console.error(`[TELEGRAM ALERTS] notifyZoAndHoRequisitionActed failed: ${error.message}`);
  }
}


async function notifyZoAndHoBackdatedProgressSubmitted(progressReport) {
  if (process.env.NODE_ENV === 'test') {
    return;
  }
  try {
    // Fetch mapped ZO or fallback to all active ZO users
    let zoRecipients = [];
    const mappedZo = await getMappedZoForJe(progressReport.created_by);
    if (mappedZo && mappedZo.telegram_chat_id && mappedZo.telegram_chat_id.trim() !== '') {
      zoRecipients = [mappedZo];
    } else {
      console.warn(`[TELEGRAM ALERTS] Mapped ZO not found or lacks chat ID for JE ${progressReport.created_by}. Falling back to all ZOs.`);
      const { data: zoUsers, error: zoErr } = await supabase
        .from('authorised_users')
        .select('display_name, telegram_chat_id')
        .eq('role', 'zo')
        .eq('is_active', true)
        .not('telegram_chat_id', 'is', null);
      if (zoErr) {
        console.warn(`[TELEGRAM ALERTS] Failed to retrieve active ZO users: ${zoErr.message}`);
      } else {
        zoRecipients = (zoUsers || []).filter(u => u.telegram_chat_id && u.telegram_chat_id.trim() !== '');
      }
    }

    const { data: hoUsers, error: hoErr } = await supabase
      .from('authorised_users')
      .select('display_name, telegram_chat_id')
      .eq('role', 'ho')
      .eq('is_active', true)
      .not('telegram_chat_id', 'is', null);

    if (hoErr) {
      console.warn(`[TELEGRAM ALERTS] Failed to retrieve HO users for backdated progress:`, hoErr);
    }

    const combined = [...zoRecipients, ...(hoUsers || [])];
    const seen = new Set();
    const recipients = [];
    for (const r of combined) {
      if (r.telegram_chat_id && r.telegram_chat_id.trim() !== '' && !seen.has(r.telegram_chat_id)) {
        seen.add(r.telegram_chat_id);
        recipients.push(r);
      }
    }

    if (recipients.length === 0) {
      console.warn(
        `[TELEGRAM ALERTS] No active ZO or HO users configured with Telegram chat IDs for backdated progress submission.`
      );
      return;
    }

    if (!TELEGRAM_BOT_TOKEN) {
      console.warn(`[TELEGRAM ALERTS] TELEGRAM_BOT_TOKEN is not set.`);
      return;
    }

    const { data: jeUser } = await supabase
      .from('authorised_users')
      .select('display_name')
      .eq('mobile_number', progressReport.created_by)
      .maybeSingle();
    const jeName = jeUser?.display_name || progressReport.created_by || 'N/A';

    const workOrder = escapeHtml(progressReport.work_order_no || 'N/A');
    const visitDate = escapeHtml(progressReport.site_visit_date || 'N/A');
    const progress = progressReport.physical_work_progress;
    const explanation = escapeHtml(progressReport.remarks_after_site_visit || 'None');
    const details = escapeHtml(progressReport.work_progress_details || 'N/A');

    const messageText =
      `⚠️ <b>Back-Dated Daily Progress Submitted</b>\n\n` +
      `<b>Work Order:</b> ${workOrder}\n` +
      `<b>Site Visit Date:</b> ${visitDate} (Back-Dated)\n` +
      `<b>Physical Progress:</b> ${progress}%\n` +
      `<b>Submitted By:</b> ${escapeHtml(jeName)}\n` +
      `<b>Progress Details:</b> ${details}\n` +
      `<b>Reason / Remarks:</b> ${explanation}\n\n` +
      `This report requires approval or rejection by a ZO or HO user on the dashboard.`;

    for (const recipient of recipients) {
      try {
        const url = `${TELEGRAM_API_BASE}/sendMessage?chat_id=${encodeURIComponent(recipient.telegram_chat_id.trim())}&text=${encodeURIComponent(messageText)}&parse_mode=HTML`;
        const response = await fetch(url);
        const data = await response.json();
        if (!data.ok) {
          console.warn(`[TELEGRAM ALERTS] Failed to send backdated progress notification to ${recipient.display_name}: ${data.description}`);
        }
      } catch (err) {
        console.warn(`[TELEGRAM ALERTS] Failed to send backdated progress notification to ${recipient.display_name}: ${err.message}`);
      }
    }
  } catch (error) {
    console.error(`[TELEGRAM ALERTS] notifyZoAndHoBackdatedProgressSubmitted failed: ${error.message}`);
  }
}

async function notifyJeProgressActed(originalReport, updatedReport) {
  if (process.env.NODE_ENV === 'test') {
    return;
  }
  try {
    const { data: jeUser, error } = await supabase
      .from('authorised_users')
      .select('display_name, telegram_chat_id')
      .eq('mobile_number', updatedReport.created_by)
      .maybeSingle();

    if (error || !jeUser) {
      console.warn(`[TELEGRAM ALERTS] Failed to retrieve JE details for progress notification:`, error);
      return;
    }

    if (!jeUser.telegram_chat_id || jeUser.telegram_chat_id.trim() === '') {
      console.warn(`[TELEGRAM ALERTS] JE user ${updatedReport.created_by} has no Telegram chat ID configured.`);
      return;
    }

    if (!TELEGRAM_BOT_TOKEN) {
      console.warn(`[TELEGRAM ALERTS] TELEGRAM_BOT_TOKEN is not set.`);
      return;
    }

    const { data: approver } = await supabase
      .from('authorised_users')
      .select('display_name')
      .eq('mobile_number', updatedReport.approved_user_id)
      .maybeSingle();
    const approverName = approver?.display_name || updatedReport.approved_user_id || 'N/A';

    const workOrder = escapeHtml(updatedReport.work_order_no || 'N/A');
    const visitDate = escapeHtml(updatedReport.site_visit_date || 'N/A');
    const remarks = escapeHtml(updatedReport.remarks_approved_authority || 'None');
    const status = updatedReport.approval_status;
    const statusFormatted = status === 'Approved' ? '✅ <b>Approved</b>' : '❌ <b>Rejected (Back-Dated)</b>';

    const messageText =
      `📢 <b>Daily Progress Review Action</b>\n\n` +
      `Your back-dated daily progress entry has been reviewed.\n\n` +
      `<b>Work Order:</b> ${workOrder}\n` +
      `<b>Site Visit Date:</b> ${visitDate}\n` +
      `<b>Review Status:</b> ${statusFormatted}\n` +
      `<b>Reviewed By:</b> ${escapeHtml(approverName)}\n` +
      `<b>Authority Remarks:</b> ${remarks}\n\n` +
      `Please check the details on your IDBP dashboard.`;

    const url = `${TELEGRAM_API_BASE}/sendMessage?chat_id=${encodeURIComponent(jeUser.telegram_chat_id.trim())}&text=${encodeURIComponent(messageText)}&parse_mode=HTML`;
    const response = await fetch(url);
    const data = await response.json();
    if (!data.ok) {
      console.warn(`[TELEGRAM ALERTS] Failed to send progress action notification to JE: ${data.description}`);
    }
  } catch (error) {
    console.error(`[TELEGRAM ALERTS] notifyJeProgressActed failed: ${error.message}`);
  }
}

async function notifyAllEstimateFinalApproved(estimate) {
  if (process.env.NODE_ENV === 'test') {
    return;
  }
  try {
    const jeMobile = estimate.created_by || estimate.je_user_id;
    const recipients = [];
    const seenChatIds = new Set();

    const addRecipient = (user) => {
      if (user && user.telegram_chat_id && user.telegram_chat_id.trim() !== '') {
        const chat = user.telegram_chat_id.trim();
        if (!seenChatIds.has(chat)) {
          seenChatIds.add(chat);
          recipients.push(user);
        }
      }
    };

    // 1. Fetch JE who created the estimate
    if (jeMobile) {
      const { data: jeUser } = await supabase
        .from('authorised_users')
        .select('display_name, telegram_chat_id')
        .eq('mobile_number', jeMobile)
        .eq('is_active', true)
        .maybeSingle();
      if (jeUser) addRecipient(jeUser);
    }

    // 2. Fetch mapped ZO for this JE
    if (jeMobile) {
      const mappedZo = await getMappedZoForJe(jeMobile);
      if (mappedZo) addRecipient(mappedZo);
    }

    // 3. Fetch all active HO and Admin users
    const { data: hoAndAdmins, error: hoErr } = await supabase
      .from('authorised_users')
      .select('display_name, telegram_chat_id')
      .in('role', ['ho', 'admin'])
      .eq('is_active', true)
      .not('telegram_chat_id', 'is', null);

    if (hoErr) {
      console.warn(`[TELEGRAM ALERTS] Failed to retrieve HO/Admin users: ${hoErr.message}`);
    } else if (hoAndAdmins) {
      hoAndAdmins.forEach(addRecipient);
    }

    if (recipients.length === 0) {
      console.warn(
        `[TELEGRAM ALERTS] No recipients configured with Telegram chat IDs for final estimate approval notification. ` +
        `Estimate: ${estimate?.estimate_id || 'N/A'}, Work Order: ${estimate?.work_order_no || 'N/A'}`
      );
      return;
    }

    if (!TELEGRAM_BOT_TOKEN) {
      console.warn(
        `[TELEGRAM ALERTS] TELEGRAM_BOT_TOKEN is not set. Silent console fallback. ` +
        `Estimate ID: ${estimate?.estimate_id}, Work Order: ${estimate?.work_order_no}`
      );
      return;
    }

    const estimateNo = escapeHtml(estimate.estimate_no || 'N/A');
    const amount = Number(estimate.estimate_amount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const workOrder = escapeHtml(estimate.work_order_no || 'N/A');
    const siteDetails = escapeHtml(estimate.projects_master?.site_details || 'N/A');
    const hoName = await getDisplayName(estimate.ho_approved_by);
    const hoApprovedBy = escapeHtml(hoName);

    const messageText =
      `<b>Cost Estimate Approved by HO</b>\n\n` +
      `<b>Estimate No:</b> ${estimateNo}\n` +
      `<b>Work Order:</b> ${workOrder}\n` +
      `<b>Site Details:</b> ${siteDetails}\n` +
      `<b>Final Approved Amount:</b> ₹${amount}\n` +
      `<b>Approved By HO:</b> ${hoApprovedBy}\n\n` +
      `The cost estimate has been approved by Head Office.`;

    for (const recipient of recipients) {
      try {
        const url = `${TELEGRAM_API_BASE}/sendMessage?chat_id=${encodeURIComponent(recipient.telegram_chat_id.trim())}&text=${encodeURIComponent(messageText)}&parse_mode=HTML`;
        const response = await fetch(url);
        const data = await response.json();
        if (!data.ok) {
          console.warn(`[TELEGRAM ALERTS] Failed to send message to ${recipient.display_name} (${recipient.telegram_chat_id}): ${data.description}`);
        } else {
          console.log(`[TELEGRAM ALERTS] Notification sent to ${recipient.display_name}`);
        }
      } catch (err) {
        console.warn(`[TELEGRAM ALERTS] Failed to send message to ${recipient.display_name}: ${err.message}`);
      }
    }
  } catch (error) {
    console.error(`[TELEGRAM ALERTS] notifyAllEstimateFinalApproved failed: ${error.message}`);
  }
}

async function notifyJeEstimateZoApproved(estimate) {
  if (process.env.NODE_ENV === 'test') {
    return;
  }
  try {
    const { data: jeUser, error } = await supabase
      .from('authorised_users')
      .select('display_name, telegram_chat_id')
      .eq('mobile_number', estimate.created_by)
      .eq('is_active', true)
      .maybeSingle();

    if (error) {
      console.warn(`[TELEGRAM ALERTS] Failed to retrieve JE user: ${error.message}`);
      return;
    }

    if (!jeUser || !jeUser.telegram_chat_id || jeUser.telegram_chat_id.trim() === '') {
      return;
    }

    if (!TELEGRAM_BOT_TOKEN) {
      return;
    }

    const estimateNo = escapeHtml(estimate.estimate_no || 'N/A');
    const amount = Number(estimate.estimate_amount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const workOrder = escapeHtml(estimate.work_order_no || 'N/A');
    const siteDetails = escapeHtml(estimate.projects_master?.site_details || 'N/A');
    const zoName = await getDisplayName(estimate.zo_approved_by);
    const zoApprovedBy = escapeHtml(zoName);

    const messageText =
      `<b>Cost Estimate Approved by ZO</b>\n\n` +
      `<b>Estimate No:</b> ${estimateNo}\n` +
      `<b>Work Order:</b> ${workOrder}\n` +
      `<b>Site Details:</b> ${siteDetails}\n` +
      `<b>Approved Zonal Amount:</b> ₹${amount}\n` +
      `<b>Approved By ZO:</b> ${zoApprovedBy}\n\n` +
      `Your cost estimate has been approved by the Zonal Office and forwarded to Head Office.`;

    const url = `${TELEGRAM_API_BASE}/sendMessage?chat_id=${encodeURIComponent(jeUser.telegram_chat_id.trim())}&text=${encodeURIComponent(messageText)}&parse_mode=HTML`;
    const response = await fetch(url);
    const data = await response.json();
    if (!data.ok) {
      console.warn(`[TELEGRAM ALERTS] Failed to send message to JE ${jeUser.display_name} (${jeUser.telegram_chat_id}): ${data.description}`);
    }
  } catch (error) {
    console.error(`[TELEGRAM ALERTS] notifyJeEstimateZoApproved failed: ${error.message}`);
  }
}

async function notifyJeEstimateRejected(estimate) {
  if (process.env.NODE_ENV === 'test') {
    return;
  }
  try {
    const { data: jeUser, error } = await supabase
      .from('authorised_users')
      .select('display_name, telegram_chat_id')
      .eq('mobile_number', estimate.created_by)
      .eq('is_active', true)
      .maybeSingle();

    if (error) {
      console.warn(`[TELEGRAM ALERTS] Failed to retrieve JE user: ${error.message}`);
      return;
    }

    if (!jeUser || !jeUser.telegram_chat_id || jeUser.telegram_chat_id.trim() === '') {
      return;
    }

    if (!TELEGRAM_BOT_TOKEN) {
      return;
    }

    const estimateNo = escapeHtml(estimate.estimate_no || 'N/A');
    const amount = Number(estimate.estimate_amount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const workOrder = escapeHtml(estimate.work_order_no || 'N/A');
    const siteDetails = escapeHtml(estimate.projects_master?.site_details || 'N/A');

    let rejectedByRole = 'Zonal Office';
    let remarks = estimate.zo_remarks || 'No remarks provided.';
    let actorMobile = estimate.zo_approved_by;
    if (estimate.estimate_status === 'Rejected by HO') {
      rejectedByRole = 'Head Office';
      remarks = estimate.ho_remarks || 'No remarks provided.';
      actorMobile = estimate.ho_approved_by;
    }
    if (!actorMobile) {
      actorMobile = estimate.last_modified_by;
    }
    const actorName = await getDisplayName(actorMobile);

    const messageText =
      `❌ <b>Cost Estimate Rejected</b>\n\n` +
      `<b>Estimate No:</b> ${estimateNo}\n` +
      `<b>Work Order:</b> ${workOrder}\n` +
      `<b>Site Details:</b> ${siteDetails}\n` +
      `<b>Amount:</b> ₹${amount}\n` +
      `<b>Rejected By:</b> ${escapeHtml(actorName)} (${rejectedByRole})\n` +
      `<b>Remarks/Reason:</b> ${escapeHtml(remarks)}\n\n` +
      `Your cost estimate has been rejected. Please review on the IDBP dashboard.`;

    const url = `${TELEGRAM_API_BASE}/sendMessage?chat_id=${encodeURIComponent(jeUser.telegram_chat_id.trim())}&text=${encodeURIComponent(messageText)}&parse_mode=HTML`;
    const response = await fetch(url);
    const data = await response.json();
    if (!data.ok) {
      console.warn(`[TELEGRAM ALERTS] Failed to send rejection message to JE ${jeUser.display_name} (${jeUser.telegram_chat_id}): ${data.description}`);
    } else {
      console.log(`[TELEGRAM ALERTS] Rejection notification sent to JE ${jeUser.display_name}`);
    }
  } catch (error) {
    console.error(`[TELEGRAM ALERTS] notifyJeEstimateRejected failed: ${error.message}`);
  }
}

async function notifyZoExcessReturnRequested(returnRequest) {
  if (process.env.NODE_ENV === 'test') {
    return;
  }
  try {
    const { data: zoUser, error } = await supabase
      .from('authorised_users')
      .select('display_name, telegram_chat_id')
      .eq('mobile_number', returnRequest.zo_user_id)
      .maybeSingle();

    if (error) {
      console.warn(`[EXCESS RETURN] Failed to retrieve ZO user: ${error.message}`);
      return;
    }

    if (!zoUser || !zoUser.telegram_chat_id || zoUser.telegram_chat_id.trim() === '') {
      console.warn(`[EXCESS RETURN] ZO user ${returnRequest.zo_user_id} has no Telegram chat ID configured.`);
      return;
    }

    if (!TELEGRAM_BOT_TOKEN) return;

    const { data: actorUser } = await supabase
      .from('authorised_users')
      .select('display_name')
      .eq('mobile_number', returnRequest.requested_by)
      .maybeSingle();
    const actorName = actorUser?.display_name || returnRequest.requested_by || 'N/A';

    const amount = Number(returnRequest.requested_amount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const remarks = escapeHtml(returnRequest.remarks_ho || 'None');

    const messageText =
      `💸 <b>Excess Fund Return Requested</b>\n\n` +
      `<b>Requested Amount:</b> ₹${amount}\n` +
      `<b>Requested By HO:</b> ${escapeHtml(actorName)}\n` +
      `<b>Remarks:</b> ${remarks}\n\n` +
      `Please accept this return request and configure the work order allocation breakdown on the IDBP console.`;

    const url = `${TELEGRAM_API_BASE}/sendMessage?chat_id=${encodeURIComponent(zoUser.telegram_chat_id.trim())}&text=${encodeURIComponent(messageText)}&parse_mode=HTML`;
    const response = await fetch(url);
    const data = await response.json();
    if (!data.ok) {
      console.warn(`[EXCESS RETURN] Failed to send return request notification to ZO: ${data.description}`);
    }
  } catch (error) {
    console.error(`[EXCESS RETURN] notifyZoExcessReturnRequested failed: ${error.message}`);
  }
}

async function notifyHoExcessReturnAccepted(returnRequest) {
  if (process.env.NODE_ENV === 'test') {
    return;
  }
  try {
    // Get ZO user details
    const { data: zoUser } = await supabase
      .from('authorised_users')
      .select('display_name, telegram_chat_id')
      .eq('mobile_number', returnRequest.zo_user_id)
      .maybeSingle();
    const zoName = zoUser?.display_name || returnRequest.zo_user_id || 'N/A';

    // Get active HO/Admin users
    const { data: hoUsers, error: hoErr } = await supabase
      .from('authorised_users')
      .select('display_name, telegram_chat_id')
      .in('role', ['ho', 'admin'])
      .eq('is_active', true)
      .not('telegram_chat_id', 'is', null);

    if (hoErr) {
      console.warn(`[EXCESS RETURN] Failed to retrieve HO users: ${hoErr.message}`);
      return;
    }

    const recipients = (hoUsers || []).filter(u => u.telegram_chat_id && u.telegram_chat_id.trim() !== '');
    if (zoUser && zoUser.telegram_chat_id && zoUser.telegram_chat_id.trim() !== '') {
      recipients.push(zoUser);
    }

    if (recipients.length === 0) return;
    if (!TELEGRAM_BOT_TOKEN) return;

    const amount = Number(returnRequest.requested_amount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

    let breakdownText = '';
    if (returnRequest.breakdown && Array.isArray(returnRequest.breakdown)) {
      breakdownText = `\n<b>Breakdown Allocation:</b>\n` + returnRequest.breakdown.map(item => {
        return `• Work Order <code>${item.work_order_no}</code>: ₹${Number(item.amount).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`;
      }).join('\n');
    }

    const messageText =
      `✅ <b>Excess Fund Return Accepted</b>\n\n` +
      `<b>Accepted By ZO:</b> ${escapeHtml(zoName)}\n` +
      `<b>Returned Amount:</b> ₹${amount}\n` +
      breakdownText + `\n\n` +
      `The funds have been successfully debited from the Zonal Office available balance.`;

    for (const recipient of recipients) {
      try {
        const url = `${TELEGRAM_API_BASE}/sendMessage?chat_id=${encodeURIComponent(recipient.telegram_chat_id.trim())}&text=${encodeURIComponent(messageText)}&parse_mode=HTML`;
        const response = await fetch(url);
        const data = await response.json();
        if (!data.ok) {
          console.warn(`[EXCESS RETURN] Failed to send return completion notification to ${recipient.display_name}: ${data.description}`);
        }
      } catch (err) {
        console.warn(`[EXCESS RETURN] Failed to send return completion notification to ${recipient.display_name}: ${err.message}`);
      }
    }
  } catch (error) {
    console.error(`[EXCESS RETURN] notifyHoExcessReturnAccepted failed: ${error.message}`);
  }
}

async function notifyHoExcessReturnRejected(returnRequest) {
  if (process.env.NODE_ENV === 'test') {
    return;
  }
  try {
    const { data: zoUser } = await supabase
      .from('authorised_users')
      .select('display_name')
      .eq('mobile_number', returnRequest.zo_user_id)
      .maybeSingle();
    const zoName = zoUser?.display_name || returnRequest.zo_user_id || 'N/A';

    const { data: hoUsers, error: hoErr } = await supabase
      .from('authorised_users')
      .select('display_name, telegram_chat_id')
      .in('role', ['ho', 'admin'])
      .eq('is_active', true)
      .not('telegram_chat_id', 'is', null);

    if (hoErr) {
      console.warn(`[EXCESS RETURN] Failed to retrieve HO users: ${hoErr.message}`);
      return;
    }

    const recipients = (hoUsers || []).filter(u => u.telegram_chat_id && u.telegram_chat_id.trim() !== '');
    if (recipients.length === 0) return;
    if (!TELEGRAM_BOT_TOKEN) return;

    const amount = Number(returnRequest.requested_amount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const remarks = escapeHtml(returnRequest.remarks_zo || 'None');

    const messageText =
      `❌ <b>Excess Fund Return Rejected</b>\n\n` +
      `<b>Rejected By ZO:</b> ${escapeHtml(zoName)}\n` +
      `<b>Requested Amount:</b> ₹${amount}\n` +
      `<b>ZO Remarks/Reason:</b> ${remarks}\n\n` +
      `The return request has been rejected by the Zonal Office.`;

    for (const recipient of recipients) {
      try {
        const url = `${TELEGRAM_API_BASE}/sendMessage?chat_id=${encodeURIComponent(recipient.telegram_chat_id.trim())}&text=${encodeURIComponent(messageText)}&parse_mode=HTML`;
        const response = await fetch(url);
        const data = await response.json();
        if (!data.ok) {
          console.warn(`[EXCESS RETURN] Failed to send rejection notification to ${recipient.display_name}: ${data.description}`);
        }
      } catch (err) {
        console.warn(`[EXCESS RETURN] Failed to send rejection notification to ${recipient.display_name}: ${err.message}`);
      }
    }
  } catch (error) {
    console.error(`[EXCESS RETURN] notifyHoExcessReturnRejected failed: ${error.message}`);
  }
}

async function notifyHoExcessReturnModified(returnRequest) {
  if (process.env.NODE_ENV === 'test') {
    return;
  }
  try {
    const { data: zoUser } = await supabase
      .from('authorised_users')
      .select('display_name')
      .eq('mobile_number', returnRequest.zo_user_id)
      .maybeSingle();
    const zoName = zoUser?.display_name || returnRequest.zo_user_id || 'N/A';

    const { data: hoUsers, error: hoErr } = await supabase
      .from('authorised_users')
      .select('display_name, telegram_chat_id')
      .in('role', ['ho', 'admin'])
      .eq('is_active', true)
      .not('telegram_chat_id', 'is', null);

    if (hoErr) {
      console.warn(`[EXCESS RETURN] Failed to retrieve HO users: ${hoErr.message}`);
      return;
    }

    const recipients = (hoUsers || []).filter(u => u.telegram_chat_id && u.telegram_chat_id.trim() !== '');
    if (recipients.length === 0) return;
    if (!TELEGRAM_BOT_TOKEN) return;

    const amount = Number(returnRequest.requested_amount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const remarks = escapeHtml(returnRequest.remarks_zo || 'None');

    const messageText =
      `🔄 <b>Excess Fund Return Modification Requested</b>\n\n` +
      `<b>Requested By ZO:</b> ${escapeHtml(zoName)}\n` +
      `<b>Requested Amount:</b> ₹${amount}\n` +
      `<b>ZO Remarks/Reason:</b> ${remarks}\n\n` +
      `The Zonal Office has requested a modification for this return request. Please review on the IDBP dashboard.`;

    for (const recipient of recipients) {
      try {
        const url = `${TELEGRAM_API_BASE}/sendMessage?chat_id=${encodeURIComponent(recipient.telegram_chat_id.trim())}&text=${encodeURIComponent(messageText)}&parse_mode=HTML`;
        const response = await fetch(url);
        const data = await response.json();
        if (!data.ok) {
          console.warn(`[EXCESS RETURN] Failed to send modification request notification to ${recipient.display_name}: ${data.description}`);
        }
      } catch (err) {
        console.warn(`[EXCESS RETURN] Failed to send modification request notification to ${recipient.display_name}: ${err.message}`);
      }
    }
  } catch (error) {
    console.error(`[EXCESS RETURN] notifyHoExcessReturnModified failed: ${error.message}`);
  }
}

async function getActiveHoTelegramRecipients() {
  const { data: hoUsers, error } = await supabase
    .from('authorised_users')
    .select('display_name, telegram_chat_id')
    .eq('role', 'ho')
    .eq('is_active', true)
    .not('telegram_chat_id', 'is', null);

  if (error) {
    console.warn(`[ACTIVITY BREAK] Failed to retrieve active HO users: ${error.message}`);
    return [];
  }

  return (hoUsers || []).filter((u) => u.telegram_chat_id && u.telegram_chat_id.trim() !== '');
}

async function getZoTelegramUserForWorkOrder(workOrderNo) {
  const { data: project, error: projErr } = await supabase
    .from('projects_master')
    .select('zo_user_id')
    .eq('work_order_no', workOrderNo)
    .maybeSingle();

  if (projErr) {
    console.warn(`[ACTIVITY BREAK] Failed to fetch project for WO ${workOrderNo}: ${projErr.message}`);
    return null;
  }
  if (!project?.zo_user_id) {
    return null;
  }

  const { data: zoUser, error: zoErr } = await supabase
    .from('authorised_users')
    .select('display_name, telegram_chat_id')
    .eq('mobile_number', project.zo_user_id)
    .eq('is_active', true)
    .maybeSingle();

  if (zoErr) {
    console.warn(`[ACTIVITY BREAK] Failed to fetch ZO user ${project.zo_user_id}: ${zoErr.message}`);
    return null;
  }

  if (!zoUser?.telegram_chat_id || zoUser.telegram_chat_id.trim() === '') {
    console.warn(`[ACTIVITY BREAK] ZO user ${project.zo_user_id} has no Telegram chat ID configured.`);
    return null;
  }

  return zoUser;
}

async function getJeTelegramUser(jeUserId) {
  const { data: jeUser, error } = await supabase
    .from('authorised_users')
    .select('display_name, telegram_chat_id')
    .eq('mobile_number', jeUserId)
    .maybeSingle();

  if (error) {
    console.warn(`[ACTIVITY BREAK] Failed to retrieve JE ${jeUserId}: ${error.message}`);
    return null;
  }
  if (!jeUser?.telegram_chat_id || jeUser.telegram_chat_id.trim() === '') {
    console.warn(`[ACTIVITY BREAK] JE user ${jeUserId} has no Telegram chat ID configured.`);
    return null;
  }

  return jeUser;
}

function formatBreakPeriodLine(breakRecord) {
  const workOrder = escapeHtml(breakRecord.work_order_no || 'N/A');
  const startDate = escapeHtml(breakRecord.start_date || 'N/A');
  const endDate = escapeHtml(breakRecord.expected_end_date || 'N/A');
  return {
    workOrder,
    startDate,
    endDate,
    periodLine: `<b>Work Order:</b> ${workOrder}\n<b>Break Period:</b> ${startDate} → ${endDate}`
  };
}

async function sendBreakTelegramMessages(recipients, messageText) {
  if (!TELEGRAM_BOT_TOKEN) {
    console.warn('[ACTIVITY BREAK] TELEGRAM_BOT_TOKEN is not set.');
    return;
  }

  for (const recipient of recipients) {
    try {
      const url = `${TELEGRAM_API_BASE}/sendMessage?chat_id=${encodeURIComponent(recipient.telegram_chat_id.trim())}&text=${encodeURIComponent(messageText)}&parse_mode=HTML`;
      const response = await fetch(url);
      const data = await response.json();
      if (!data.ok) {
        console.warn(
          `[ACTIVITY BREAK] Failed to send notification to ${recipient.display_name || 'recipient'}: ${data.description}`
        );
      }
    } catch (err) {
      console.warn(
        `[ACTIVITY BREAK] Failed to send notification to ${recipient.display_name || 'recipient'}: ${err.message}`
      );
    }
  }
}

async function notifyBreakRequestSubmitted(breakRecord) {
  if (process.env.NODE_ENV === 'test') {
    return;
  }
  try {
    const { data: jeUserMeta } = await supabase
      .from('authorised_users')
      .select('display_name')
      .eq('mobile_number', breakRecord.je_user_id)
      .maybeSingle();
    const jeName = escapeHtml(jeUserMeta?.display_name || breakRecord.je_user_id || 'N/A');
    const remarks = escapeHtml(breakRecord.je_remarks || 'None');
    const { periodLine } = formatBreakPeriodLine(breakRecord);

    const messageText =
      `📥 <b>New Activity Break Request</b>\n\n` +
      `${periodLine}\n` +
      `<b>Submitted By:</b> ${jeName}\n` +
      `<b>Reason:</b> ${remarks}\n\n` +
      `Please review this activity break request on the IDBP dashboard.`;

    const zoUser = await getZoTelegramUserForWorkOrder(breakRecord.work_order_no);
    const hoUsers = await getActiveHoTelegramRecipients();
    const recipients = [...(zoUser ? [zoUser] : []), ...hoUsers];

    if (recipients.length === 0) {
      console.warn('[ACTIVITY BREAK] No ZO/HO Telegram recipients for new break request.');
      return;
    }

    await sendBreakTelegramMessages(recipients, messageText);
  } catch (error) {
    console.error(`[ACTIVITY BREAK] notifyBreakRequestSubmitted failed: ${error.message}`);
  }
}

async function notifyBreakZoActed(breakRecord) {
  if (process.env.NODE_ENV === 'test') {
    return;
  }
  try {
    const accepted = breakRecord.status === 'Pending HO Review';
    const zoRemarks = escapeHtml(breakRecord.zo_remarks || 'None');
    const { periodLine } = formatBreakPeriodLine(breakRecord);

    const jeUser = await getJeTelegramUser(breakRecord.je_user_id);
    if (jeUser) {
      const jeMessage = accepted
        ? `✅ <b>Activity Break Accepted by ZO</b>\n\n` +
        `Your activity break request was accepted by the Zonal Office and is now pending HO approval.\n\n` +
        `${periodLine}\n` +
        `<b>ZO Remarks:</b> ${zoRemarks}\n\n` +
        `You will be notified once HO takes final action.`
        : `❌ <b>Activity Break Rejected by ZO</b>\n\n` +
        `Your activity break request was rejected by the Zonal Office.\n\n` +
        `${periodLine}\n` +
        `<b>ZO Remarks:</b> ${zoRemarks}\n\n` +
        `You may submit a new request if needed.`;
      await sendBreakTelegramMessages([jeUser], jeMessage);
    }

    const hoUsers = await getActiveHoTelegramRecipients();
    if (hoUsers.length > 0) {
      const hoMessage = accepted
        ? `📋 <b>Activity Break Pending HO Approval</b>\n\n` +
        `The Zonal Office accepted an activity break request. HO approval is required.\n\n` +
        `${periodLine}\n` +
        `<b>ZO Remarks:</b> ${zoRemarks}\n\n` +
        `Please review on the IDBP dashboard.`
        : `❌ <b>Activity Break Rejected by ZO</b>\n\n` +
        `The Zonal Office rejected an activity break request.\n\n` +
        `${periodLine}\n` +
        `<b>ZO Remarks:</b> ${zoRemarks}`;
      await sendBreakTelegramMessages(hoUsers, hoMessage);
    }
  } catch (error) {
    console.error(`[ACTIVITY BREAK] notifyBreakZoActed failed: ${error.message}`);
  }
}

async function notifyBreakHoApproved(breakRecord) {
  if (process.env.NODE_ENV === 'test') {
    return;
  }
  try {
    const { periodLine } = formatBreakPeriodLine(breakRecord);

    const jeUser = await getJeTelegramUser(breakRecord.je_user_id);
    if (jeUser) {
      const jeMessage =
        `⏸️ <b>Activity Break Approved</b>\n\n` +
        `Your activity break request has been approved by HO. Daily progress submissions are paused until the break is formally reopened.\n\n` +
        `${periodLine}\n\n` +
        `Please check the details on your IDBP dashboard.`;
      await sendBreakTelegramMessages([jeUser], jeMessage);
    }

    const zoUser = await getZoTelegramUserForWorkOrder(breakRecord.work_order_no);
    if (zoUser) {
      const zoMessage =
        `⏸️ <b>Activity Break Now Active</b>\n\n` +
        `HO has approved the activity break for this work order. The site is now on break.\n\n` +
        `${periodLine}\n\n` +
        `Daily progress submissions are blocked until you request and HO approves reopen.`;
      await sendBreakTelegramMessages([zoUser], zoMessage);
    }
  } catch (error) {
    console.error(`[ACTIVITY BREAK] notifyBreakHoApproved failed: ${error.message}`);
  }
}

async function notifyBreakReopenRequested(breakRecord) {
  if (process.env.NODE_ENV === 'test') {
    return;
  }
  try {
    const reopenRemarks = escapeHtml(breakRecord.reopen_remarks || 'None');
    const { periodLine } = formatBreakPeriodLine(breakRecord);

    const hoUsers = await getActiveHoTelegramRecipients();
    if (hoUsers.length > 0) {
      const hoMessage =
        `🔄 <b>Activity Break Reopen Requested</b>\n\n` +
        `The Zonal Office requested to reopen this activity break. HO approval is required.\n\n` +
        `${periodLine}\n` +
        `<b>ZO Remarks:</b> ${reopenRemarks}\n\n` +
        `Please review on the IDBP dashboard.`;
      await sendBreakTelegramMessages(hoUsers, hoMessage);
    }
  } catch (error) {
    console.error(`[ACTIVITY BREAK] notifyBreakReopenRequested failed: ${error.message}`);
  }
}

async function notifyBreakStatusChanged(breakRecord, newStatus) {
  if (process.env.NODE_ENV === 'test') {
    return;
  }
  if (newStatus !== 'Ended') {
    return;
  }
  try {
    const { periodLine } = formatBreakPeriodLine(breakRecord);

    const jeUser = await getJeTelegramUser(breakRecord.je_user_id);
    if (jeUser) {
      const jeMessage =
        `▶️ <b>Activity Break Ended</b>\n\n` +
        `Your activity break has ended. Daily progress submissions and inactivity monitoring have resumed.\n\n` +
        `${periodLine}\n\n` +
        `Please check the details on your IDBP dashboard.`;
      await sendBreakTelegramMessages([jeUser], jeMessage);
    }

    const zoUser = await getZoTelegramUserForWorkOrder(breakRecord.work_order_no);
    if (zoUser) {
      const zoMessage =
        `▶️ <b>Activity Break Reopen Approved</b>\n\n` +
        `HO approved the reopen request for this work order. The break has ended and daily progress submissions have resumed.\n\n` +
        `${periodLine}\n\n` +
        `Please check the details on the IDBP dashboard.`;
      await sendBreakTelegramMessages([zoUser], zoMessage);
    }
  } catch (error) {
    console.error(`[ACTIVITY BREAK] notifyBreakStatusChanged failed: ${error.message}`);
  }
}

// ============================================================================
// Accounts HO-Approval module notifications
// ============================================================================

const fmtInr = (val) => Number(val || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * Event 1 — Sheet submitted for HO review. To: all HO.
 */
async function notifyHoAcctSheetSubmitted(sheet) {
  if (process.env.NODE_ENV === 'test') return;
  try {
    const recipients = await getRoleRecipients('ho');
    const submitterName = await getDisplayName(sheet.submitted_by || sheet.created_by);

    const messageText =
      `📥 <b>New Requisition Sheet Submitted</b>\n\n` +
      `<b>Sheet No:</b> ${escapeHtml(sheet.sheet_number)}\n` +
      `<b>Line Items:</b> ${sheet.row_count_at_submission ?? 'N/A'}\n` +
      `<b>Submitted By:</b> ${escapeHtml(submitterName)}\n\n` +
      `Please review this sheet on the IDBP dashboard.`;

    await broadcastTelegram(recipients, messageText, '[ACCT SHEET]');
  } catch (error) {
    console.error(`[ACCT SHEET] notifyHoAcctSheetSubmitted failed: ${error.message}`);
  }
}

/**
 * Event 2 — HO has cleared every Pending HO Review / On Hold item on this sheet
 * (a "review session" boundary, not a terminal sheet state — items can cycle
 * back in via Return->Resubmit or Reject->Reopen and trigger this again later).
 * Called by the controller right after any actOnLineItem success, once it has
 * confirmed no items on the sheet remain in those two statuses.
 * To: the accounts user who created the sheet.
 */
// Split out from notifyAcctSheetReviewComplete so the message formatting —
// including the Returned/Rejected breakdown that replaced their own
// individual Telegram messages — can be unit-tested without a DB or network.
function buildReviewCompleteMessage(sheetNumber, items) {
  const counts = {};
  let approvedAmount = 0;
  const returnedOrRejected = [];
  for (const item of items || []) {
    const status = item.requisition_status || 'Unknown';
    counts[status] = (counts[status] || 0) + 1;
    if (status === 'Approved' || status === 'Partially Approved') {
      approvedAmount += Number(item.ho_pass_amount || 0);
    }
    if (status === 'Returned for Correction' || status === 'Rejected') {
      returnedOrRejected.push(item);
    }
  }

  const lines = [
    `<b>Approved:</b> ${counts['Approved'] || 0}`,
    `<b>Partially Approved:</b> ${counts['Partially Approved'] || 0}`,
    `<b>On Hold:</b> ${counts['On Hold'] || 0}`,
    `<b>Returned for Correction:</b> ${counts['Returned for Correction'] || 0}`,
    `<b>Rejected:</b> ${counts['Rejected'] || 0}`
  ];

  const returnedOrRejectedBlock = returnedOrRejected.length > 0
    ? '\n\n<b>Needs your attention:</b>\n' + returnedOrRejected.map(item =>
        `• ${escapeHtml(item.particulars || 'N/A')} (₹${fmtInr(item.req_amount)}) — ` +
        `${item.requisition_status === 'Rejected' ? 'Rejected' : 'Returned'}` +
        (item.ho_remarks ? `: ${escapeHtml(item.ho_remarks)}` : '')
      ).join('\n')
    : '';

  return (
    `<b>Sheet ${escapeHtml(sheetNumber)} — HO Review Complete</b>\n\n` +
    lines.join('\n') + '\n' +
    `<b>Total Approved Amount:</b> ₹${fmtInr(approvedAmount)}` +
    returnedOrRejectedBlock + '\n\n' +
    `Please review the outcomes on the IDBP dashboard.`
  );
}

async function notifyAcctSheetReviewComplete(sheetId) {
  if (process.env.NODE_ENV === 'test') return;
  try {
    const { data: sheet, error: sheetErr } = await supabase
      .from('acct_requisition_sheets')
      .select('sheet_number, created_by')
      .eq('id', sheetId)
      .maybeSingle();
    if (sheetErr || !sheet) {
      console.warn(`[ACCT SHEET] Failed to fetch sheet ${sheetId} for review-complete notification: ${sheetErr?.message}`);
      return;
    }

    // Return/Reject used to each fire their own Telegram message the instant
    // HO actioned them — with a large sheet that meant one ping per item,
    // back-to-back, as HO worked through the queue. Folding their details
    // into this one end-of-review summary instead (which already fires
    // exactly once, when the last Pending/On-Hold item on the sheet clears)
    // keeps the accounts user informed without the spam.
    const { data: items, error: itemsErr } = await supabase
      .from('acct_requisition_line_items')
      .select('particulars, requisition_status, req_amount, ho_pass_amount, ho_remarks')
      .eq('sheet_id', sheetId);
    if (itemsErr) {
      console.warn(`[ACCT SHEET] Failed to fetch line items for sheet ${sheetId}: ${itemsErr.message}`);
      return;
    }

    const { data: acctUser, error: userErr } = await supabase
      .from('authorised_users')
      .select('display_name, telegram_chat_id')
      .eq('mobile_number', sheet.created_by)
      .maybeSingle();
    if (userErr || !acctUser || !acctUser.telegram_chat_id || acctUser.telegram_chat_id.trim() === '') {
      console.warn(`[ACCT SHEET] Accounts user ${sheet.created_by} has no Telegram chat ID configured for review-complete notification.`);
      return;
    }

    const messageText = buildReviewCompleteMessage(sheet.sheet_number, items);
    await broadcastTelegram([acctUser], messageText, '[ACCT SHEET]');
  } catch (error) {
    console.error(`[ACCT SHEET] notifyAcctSheetReviewComplete failed: ${error.message}`);
  }
}

/**
 * Event 5 — a returned item was resubmitted. To: the HO who returned it
 * (last_ho_actioned_by), falling back to all HO if that's unavailable.
 */
async function notifyHoAcctItemResubmitted(item) {
  if (process.env.NODE_ENV === 'test') return;
  try {
    let recipients = [];
    if (item.last_ho_actioned_by) {
      const { data: hoUser } = await supabase
        .from('authorised_users')
        .select('display_name, telegram_chat_id')
        .eq('mobile_number', item.last_ho_actioned_by)
        .maybeSingle();
      if (hoUser && hoUser.telegram_chat_id && hoUser.telegram_chat_id.trim() !== '') {
        recipients = [hoUser];
      }
    }
    if (recipients.length === 0) {
      recipients = await getRoleRecipients('ho');
    }

    const resubmitterName = await getDisplayName(item.created_by);
    const messageText =
      `<b>Line Item Resubmitted</b>\n\n` +
      `<b>Particulars:</b> ${escapeHtml(item.particulars || 'N/A')}\n` +
      `<b>Amount:</b> ₹${fmtInr(item.req_amount)}\n` +
      `<b>Resubmitted By:</b> ${escapeHtml(resubmitterName)}`;

    await broadcastTelegram(recipients, messageText, '[ACCT ITEM]');
  } catch (error) {
    console.error(`[ACCT ITEM] notifyHoAcctItemResubmitted failed: ${error.message}`);
  }
}

/**
 * Event 6 — HO tried to approve/partial-approve but the bank balance guardrail
 * (BAL01) blocked it. To: all Accounts.
 */
async function notifyAcctBankBalanceInsufficient(bankName, remaining, requested) {
  if (process.env.NODE_ENV === 'test') return;
  try {
    const recipients = await getRoleRecipients('accounts');
    const messageText =
      `⚠️ <b>Approval Blocked — Insufficient Balance</b>\n\n` +
      `<b>Bank:</b> ${escapeHtml(bankName)}\n` +
      `<b>Remaining:</b> ₹${fmtInr(remaining)}\n` +
      `<b>Requested:</b> ₹${fmtInr(requested)}\n\n` +
      `This bank needs reconciliation before HO can approve further items against it.`;

    await broadcastTelegram(recipients, messageText, '[ACCT BANK]');
  } catch (error) {
    console.error(`[ACCT BANK] notifyAcctBankBalanceInsufficient failed: ${error.message}`);
  }
}

/**
 * Event 7 — a Bulk NEFT export file was generated. To: all Accounts.
 */
async function notifyAcctBulkNeftExported(sheetId, itemCount, totalAmount, exportedByMobile) {
  if (process.env.NODE_ENV === 'test') return;
  try {
    const { data: sheet } = await supabase
      .from('acct_requisition_sheets')
      .select('sheet_number')
      .eq('id', sheetId)
      .maybeSingle();

    const recipients = await getRoleRecipients('accounts');
    const exporterName = await getDisplayName(exportedByMobile);

    const messageText =
      `<b>Bulk NEFT Export Generated</b>\n\n` +
      `<b>Sheet No:</b> ${escapeHtml(sheet?.sheet_number || sheetId)}\n` +
      `<b>Items:</b> ${itemCount}\n` +
      `<b>Total:</b> ₹${fmtInr(totalAmount)}\n` +
      `<b>Exported By:</b> ${escapeHtml(exporterName)}`;

    await broadcastTelegram(recipients, messageText, '[ACCT NEFT]');
  } catch (error) {
    console.error(`[ACCT NEFT] notifyAcctBulkNeftExported failed: ${error.message}`);
  }
}

/**
 * Event 8 — a bank balance was manually credited/debited/reconciled (not a
 * brand-new bank being added). To: all Accounts.
 */
async function notifyAcctBankBalanceAdjusted(bankName, direction, delta, newBalance, actorMobile) {
  if (process.env.NODE_ENV === 'test') return;
  try {
    const recipients = await getRoleRecipients('accounts');
    const actorName = await getDisplayName(actorMobile);

    const messageText =
      `<b>Bank Balance Adjusted</b>\n\n` +
      `<b>Bank:</b> ${escapeHtml(bankName)}\n` +
      `<b>${escapeHtml(direction)}:</b> ₹${fmtInr(Math.abs(delta))}\n` +
      `<b>New Balance:</b> ₹${fmtInr(newBalance)}\n` +
      `<b>By:</b> ${escapeHtml(actorName)}`;

    await broadcastTelegram(recipients, messageText, '[ACCT BANK]');
  } catch (error) {
    console.error(`[ACCT BANK] notifyAcctBankBalanceAdjusted failed: ${error.message}`);
  }
}

/**
 * Resolves active ZO recipients (with telegram_chat_id) responsible for a Work Order.
 * Checks work_order_mappings -> je_zo_mappings -> authorised_users.
 * Falls back to JE mapping or all active ZO users.
 */
async function getZoUsersForWorkOrder(workOrderNo, jeUserId = null) {
  try {
    let zoMobiles = [];
    if (workOrderNo) {
      const { data: womData, error: womErr } = await supabase
        .from('work_order_mappings')
        .select('je_user_id')
        .eq('work_order_no', workOrderNo)
        .eq('is_active', true);

      if (!womErr && womData && womData.length > 0) {
        const jeIds = womData.map(r => r.je_user_id).filter(Boolean);
        if (jeIds.length > 0) {
          const { data: jzmData, error: jzmErr } = await supabase
            .from('je_zo_mappings')
            .select('zo_user_id')
            .in('je_user_id', jeIds)
            .eq('is_active', true);

          if (!jzmErr && jzmData && jzmData.length > 0) {
            zoMobiles = [...new Set(jzmData.map(r => r.zo_user_id).filter(Boolean))];
          }
        }
      }
    }

    if (zoMobiles.length === 0 && jeUserId) {
      const { data: mapping } = await supabase
        .from('je_zo_mappings')
        .select('zo_user_id')
        .eq('je_user_id', jeUserId)
        .eq('is_active', true)
        .maybeSingle();
      if (mapping?.zo_user_id) {
        zoMobiles = [mapping.zo_user_id];
      }
    }

    if (zoMobiles.length > 0) {
      const { data: zoUsers, error: zoErr } = await supabase
        .from('authorised_users')
        .select('display_name, telegram_chat_id')
        .in('mobile_number', zoMobiles)
        .eq('role', 'zo')
        .eq('is_active', true)
        .not('telegram_chat_id', 'is', null);

      if (!zoErr && zoUsers && zoUsers.length > 0) {
        const valid = zoUsers.filter(u => u.telegram_chat_id && u.telegram_chat_id.trim() !== '');
        if (valid.length > 0) return valid;
      }
    }

    // Fallback: all active ZO users with telegram chat IDs
    return await getRoleRecipients('zo');
  } catch (err) {
    console.warn(`[TELEGRAM ALERTS] getZoUsersForWorkOrder error: ${err.message}`);
    return await getRoleRecipients('zo');
  }
}

/**
 * Sends a notification to the respective ZO when a subcontract estimate is submitted or resubmitted.
 * @param {object} estimate - The subcontract estimate record
 * @param {string} actorMobile - Mobile number of the submitting actor
 * @param {string} actorRole - Role of the submitting actor ('je' / 'admin')
 * @param {string|null} remarks - Remarks if any
 */
async function notifyZoSubcontractEstimateSubmitted(estimate, actorMobile, actorRole = 'je', remarks = null) {
  if (process.env.NODE_ENV === 'test' || process.env.TELEGRAM_MODE === 'disabled') {
    return;
  }
  try {
    const recipients = await getZoUsersForWorkOrder(estimate?.work_order_no, estimate?.je_user_id || actorMobile);
    if (!recipients.length) {
      console.warn(`[SUBCONTRACT ESTIMATE ALERTS] No ZO recipients found with telegram_chat_id for WO ${estimate?.work_order_no}`);
      return;
    }

    let siteDetails = 'N/A';
    if (estimate?.work_order_no) {
      const { data: project } = await supabase
        .from('projects_master')
        .select('site_details')
        .eq('work_order_no', estimate.work_order_no)
        .maybeSingle();
      if (project?.site_details) {
        siteDetails = project.site_details;
      }
    }

    const actorName = await getDisplayName(actorMobile);
    const revision = estimate?.estimate_revision ?? 0;
    const isResubmit = revision > 0 || estimate?.estimate_status === 'Submitted' && estimate?.updated_at !== estimate?.created_at;
    const headerTitle = isResubmit ? '📋 <b>Subcontract Estimate Resubmitted</b>' : '📋 <b>New Subcontract Estimate Submitted</b>';

    let messageText =
      `${headerTitle}\n\n` +
      `<b>Work Order:</b> ${escapeHtml(estimate?.work_order_no || 'N/A')}\n` +
      `<b>Site Details:</b> ${escapeHtml(siteDetails)}\n` +
      `<b>Revision:</b> ${revision}\n` +
      `<b>Projected Total:</b> ₹${fmtInr(estimate?.estimate_amount)}\n` +
      `<b>Submitted By:</b> ${escapeHtml(actorName)} (${escapeHtml(actorRole)})\n`;

    if (remarks && remarks.trim()) {
      messageText += `<b>Remarks:</b> ${escapeHtml(remarks.trim())}\n`;
    }
    messageText += `\nPlease review this subcontract estimate on the IDBP dashboard.`;

    await broadcastTelegram(recipients, messageText, '[SUBCONTRACT ESTIMATE ALERTS]');
  } catch (error) {
    console.error(`[SUBCONTRACT ESTIMATE ALERTS] notifyZoSubcontractEstimateSubmitted failed: ${error.message}`);
  }
}

/**
 * Sends a notification to HO when a subcontract estimate is approved by ZO.
 * @param {object} estimate - The subcontract estimate record
 * @param {string} actorMobile - Mobile number of the approving ZO actor
 * @param {string|null} remarks - Approval remarks if any
 */
async function notifyHoSubcontractEstimateApproved(estimate, actorMobile, remarks = null) {
  if (process.env.NODE_ENV === 'test' || process.env.TELEGRAM_MODE === 'disabled') {
    return;
  }
  try {
    const recipients = await getRoleRecipients('ho');
    if (!recipients.length) {
      console.warn(`[SUBCONTRACT ESTIMATE ALERTS] No HO recipients found with telegram_chat_id for estimate ${estimate?.subcontract_estimate_id}`);
      return;
    }

    let siteDetails = 'N/A';
    if (estimate?.work_order_no) {
      const { data: project } = await supabase
        .from('projects_master')
        .select('site_details')
        .eq('work_order_no', estimate.work_order_no)
        .maybeSingle();
      if (project?.site_details) {
        siteDetails = project.site_details;
      }
    }

    const zoName = await getDisplayName(actorMobile);
    const revision = estimate?.estimate_revision ?? 0;

    let messageText =
      `📋 <b>Subcontract Estimate Approved by ZO</b>\n\n` +
      `<b>Work Order:</b> ${escapeHtml(estimate?.work_order_no || 'N/A')}\n` +
      `<b>Site Details:</b> ${escapeHtml(siteDetails)}\n` +
      `<b>Revision:</b> ${revision}\n` +
      `<b>Approved Zonal Total:</b> ₹${fmtInr(estimate?.estimate_amount)}\n` +
      `<b>Approved By ZO:</b> ${escapeHtml(zoName)}\n`;

    if (remarks && remarks.trim()) {
      messageText += `<b>ZO Remarks:</b> ${escapeHtml(remarks.trim())}\n`;
    }
    messageText += `\nPlease review and finalize this subcontract estimate on the IDBP dashboard.`;

    await broadcastTelegram(recipients, messageText, '[SUBCONTRACT ESTIMATE ALERTS]');
  } catch (error) {
    console.error(`[SUBCONTRACT ESTIMATE ALERTS] notifyHoSubcontractEstimateApproved failed: ${error.message}`);
  }
}

/**
 * Retrieves the active JE user details (display_name, telegram_chat_id) for a given work order.
 * Checks direct candidate mobile (estimate.je_user_id or estimate.created_by) and active work_order_mappings.
 * @param {string} workOrderNo
 * @param {string|null} jeUserId
 * @returns {Promise<Array<{display_name: string, telegram_chat_id: string}>>}
 */
async function getJeUsersForWorkOrder(workOrderNo, jeUserId = null) {
  try {
    const recipients = [];
    const seenChatIds = new Set();

    const addRecipient = (user) => {
      if (user && user.telegram_chat_id && user.telegram_chat_id.trim() !== '') {
        const chat = user.telegram_chat_id.trim();
        if (!seenChatIds.has(chat)) {
          seenChatIds.add(chat);
          recipients.push(user);
        }
      }
    };

    // 1. Direct JE candidate (e.g. estimate.je_user_id or estimate.created_by)
    if (jeUserId) {
      const { data: directUser } = await supabase
        .from('authorised_users')
        .select('display_name, telegram_chat_id, mobile_number')
        .eq('mobile_number', jeUserId)
        .eq('is_active', true)
        .maybeSingle();
      if (directUser) addRecipient(directUser);
    }

    // 2. Active work_order_mappings for this work order
    if (workOrderNo) {
      const { data: mappings } = await supabase
        .from('work_order_mappings')
        .select('je_user_id')
        .eq('work_order_no', workOrderNo)
        .eq('is_active', true);

      if (mappings && mappings.length > 0) {
        const jeMobiles = mappings.map(m => m.je_user_id).filter(Boolean);
        if (jeMobiles.length > 0) {
          const { data: mappedUsers } = await supabase
            .from('authorised_users')
            .select('display_name, telegram_chat_id, mobile_number')
            .in('mobile_number', jeMobiles)
            .eq('is_active', true);
          (mappedUsers || []).forEach(addRecipient);
        }
      }
    }

    return recipients;
  } catch (err) {
    console.warn(`[SUBCONTRACT ESTIMATE ALERTS] getJeUsersForWorkOrder error: ${err.message}`);
    return [];
  }
}

/**
 * Sends a notification to JE when a subcontract estimate is approved by ZO.
 * @param {object} estimate - The subcontract estimate record
 * @param {string} actorMobile - Mobile number of the approving ZO actor
 * @param {string|null} remarks - Approval remarks if any
 */
async function notifyJeSubcontractEstimateZoApproved(estimate, actorMobile, remarks = null) {
  if (process.env.NODE_ENV === 'test' || process.env.TELEGRAM_MODE === 'disabled') {
    return;
  }
  try {
    const recipients = await getJeUsersForWorkOrder(estimate?.work_order_no, estimate?.je_user_id || estimate?.created_by);
    if (!recipients.length) {
      console.warn(`[SUBCONTRACT ESTIMATE ALERTS] No JE recipients found with telegram_chat_id for WO ${estimate?.work_order_no}`);
      return;
    }

    let siteDetails = 'N/A';
    if (estimate?.work_order_no) {
      const { data: project } = await supabase
        .from('projects_master')
        .select('site_details')
        .eq('work_order_no', estimate.work_order_no)
        .maybeSingle();
      if (project?.site_details) {
        siteDetails = project.site_details;
      }
    }

    const zoName = await getDisplayName(actorMobile || estimate?.zo_approved_by);
    const revision = estimate?.estimate_revision ?? 0;

    let messageText =
      `📋 <b>Subcontract Estimate Approved by ZO</b>\n\n` +
      `<b>Work Order:</b> ${escapeHtml(estimate?.work_order_no || 'N/A')}\n` +
      `<b>Site Details:</b> ${escapeHtml(siteDetails)}\n` +
      `<b>Revision:</b> ${revision}\n` +
      `<b>Approved Zonal Amount:</b> ₹${fmtInr(estimate?.estimate_amount)}\n` +
      `<b>Approved By ZO:</b> ${escapeHtml(zoName)}\n`;

    const effectiveRemarks = remarks || estimate?.zo_remarks;
    if (effectiveRemarks && effectiveRemarks.trim()) {
      messageText += `<b>ZO Remarks:</b> ${escapeHtml(effectiveRemarks.trim())}\n`;
    }
    messageText += `\nYour subcontract estimate has been approved by the Zonal Office and forwarded to Head Office.`;

    await broadcastTelegram(recipients, messageText, '[SUBCONTRACT ESTIMATE ALERTS]');
  } catch (error) {
    console.error(`[SUBCONTRACT ESTIMATE ALERTS] notifyJeSubcontractEstimateZoApproved failed: ${error.message}`);
  }
}

/**
 * Sends a notification to JE, ZO, and HO when a subcontract estimate is final approved by HO.
 * @param {object} estimate - The subcontract estimate record
 * @param {string} actorMobile - Mobile number of the approving HO actor
 * @param {string|null} remarks - Approval remarks if any
 */
async function notifyAllSubcontractEstimateFinalApproved(estimate, actorMobile, remarks = null) {
  if (process.env.NODE_ENV === 'test' || process.env.TELEGRAM_MODE === 'disabled') {
    return;
  }
  try {
    const recipients = [];
    const seenChatIds = new Set();

    const addRecipient = (user) => {
      if (user && user.telegram_chat_id && user.telegram_chat_id.trim() !== '') {
        const chat = user.telegram_chat_id.trim();
        if (!seenChatIds.has(chat)) {
          seenChatIds.add(chat);
          recipients.push(user);
        }
      }
    };

    // 1. JE recipients
    const jeUsers = await getJeUsersForWorkOrder(estimate?.work_order_no, estimate?.je_user_id || estimate?.created_by);
    jeUsers.forEach(addRecipient);

    // 2. Mapped ZO recipients
    const zoUsers = await getZoUsersForWorkOrder(estimate?.work_order_no, estimate?.je_user_id || estimate?.created_by);
    zoUsers.forEach(addRecipient);

    // 3. HO and Admin users
    const hoUsers = await getRoleRecipients('ho');
    hoUsers.forEach(addRecipient);
    const adminUsers = await getRoleRecipients('admin');
    adminUsers.forEach(addRecipient);

    if (!recipients.length) {
      console.warn(`[SUBCONTRACT ESTIMATE ALERTS] No recipients configured with telegram_chat_id for final approval of WO ${estimate?.work_order_no}`);
      return;
    }

    let siteDetails = 'N/A';
    if (estimate?.work_order_no) {
      const { data: project } = await supabase
        .from('projects_master')
        .select('site_details')
        .eq('work_order_no', estimate.work_order_no)
        .maybeSingle();
      if (project?.site_details) {
        siteDetails = project.site_details;
      }
    }

    const hoName = await getDisplayName(actorMobile || estimate?.ho_approved_by);
    const revision = estimate?.estimate_revision ?? 0;

    let messageText =
      `📋 <b>Subcontract Estimate Approved by HO</b>\n\n` +
      `<b>Work Order:</b> ${escapeHtml(estimate?.work_order_no || 'N/A')}\n` +
      `<b>Site Details:</b> ${escapeHtml(siteDetails)}\n` +
      `<b>Revision:</b> ${revision}\n` +
      `<b>Final Approved Amount:</b> ₹${fmtInr(estimate?.estimate_amount)}\n` +
      `<b>Approved By HO:</b> ${escapeHtml(hoName)}\n`;

    const effectiveRemarks = remarks || estimate?.ho_remarks;
    if (effectiveRemarks && effectiveRemarks.trim()) {
      messageText += `<b>HO Remarks:</b> ${escapeHtml(effectiveRemarks.trim())}\n`;
    }
    messageText += `\nThe subcontract estimate has been approved by Head Office.`;

    await broadcastTelegram(recipients, messageText, '[SUBCONTRACT ESTIMATE ALERTS]');
  } catch (error) {
    console.error(`[SUBCONTRACT ESTIMATE ALERTS] notifyAllSubcontractEstimateFinalApproved failed: ${error.message}`);
  }
}

/**
 * Sends a notification to JE when a subcontract estimate revision is requested by ZO or HO.
 * @param {object} estimate - The subcontract estimate record
 * @param {string} actorMobile - Mobile number of requesting actor
 * @param {string|null} remarks - Revision remarks
 * @param {object|null} revisionLog - Latest revision log record if available
 */
async function notifyJeSubcontractEstimateRevisionRequested(estimate, actorMobile, remarks = null, revisionLog = null) {
  if (process.env.NODE_ENV === 'test' || process.env.TELEGRAM_MODE === 'disabled') {
    return;
  }
  try {
    const recipients = await getJeUsersForWorkOrder(estimate?.work_order_no, estimate?.je_user_id || estimate?.created_by);
    if (!recipients.length) {
      console.warn(`[SUBCONTRACT ESTIMATE ALERTS] No JE recipients found with telegram_chat_id for WO ${estimate?.work_order_no}`);
      return;
    }

    let siteDetails = 'N/A';
    if (estimate?.work_order_no) {
      const { data: project } = await supabase
        .from('projects_master')
        .select('site_details')
        .eq('work_order_no', estimate.work_order_no)
        .maybeSingle();
      if (project?.site_details) {
        siteDetails = project.site_details;
      }
    }

    const stage = revisionLog?.stage || (estimate?.estimate_status === 'HO Revision Requested' ? 'HO' : 'ZO');
    const approveField = stage === 'ZO' ? 'zo_office_approve' : 'ho_office_approve';

    let lines = estimate?.project_subcontract_estimate_lines;
    if (!lines && estimate?.subcontract_estimate_id) {
      const { data: fetchedLines } = await supabase
        .from('project_subcontract_estimate_lines')
        .select('zo_office_approve, ho_office_approve, final_approved_revision')
        .eq('subcontract_estimate_id', estimate.subcontract_estimate_id);
      lines = fetchedLines || [];
    }
    const currentLines = (lines || []).filter(l => l.final_approved_revision == null);
    const totalRows = currentLines.length;
    const notApprovedRows = currentLines.filter(l => l[approveField] === 'Not Approve').length;

    const requestedByMob = actorMobile || revisionLog?.requested_by;
    const requestedByName = await getDisplayName(requestedByMob);

    const revisionCycle = revisionLog?.revision_cycle ?? (estimate?.estimate_revision ?? 0) + 1;
    let deadlineText = '24 hours';
    if (revisionLog?.revision_deadline) {
      deadlineText = `${new Date(revisionLog.revision_deadline).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} (IST)`;
    }

    const effectiveRemarks = remarks || (stage === 'ZO' ? estimate?.zo_remarks : estimate?.ho_remarks);

    let messageText =
      `⚠️ <b>Subcontract Estimate Revision Requested (${stage})</b>\n\n` +
      `<b>Work Order:</b> ${escapeHtml(estimate?.work_order_no || 'N/A')}\n` +
      `<b>Site Details:</b> ${escapeHtml(siteDetails)}\n` +
      `<b>Revision Cycle:</b> ${revisionCycle}\n` +
      `<b>Requested By:</b> ${escapeHtml(requestedByName)} (${stage})\n` +
      `<b>Unapproved Rows:</b> ${notApprovedRows} out of ${totalRows} rows not approved\n` +
      `<b>Deadline:</b> ${deadlineText}\n`;

    if (effectiveRemarks && effectiveRemarks.trim()) {
      messageText += `<b>Remarks:</b> ${escapeHtml(effectiveRemarks.trim())}\n`;
    }
    messageText += `\nPlease review the remarks and resubmit the revised estimate on the IDBP dashboard.`;

    await broadcastTelegram(recipients, messageText, '[SUBCONTRACT ESTIMATE ALERTS]');
  } catch (error) {
    console.error(`[SUBCONTRACT ESTIMATE ALERTS] notifyJeSubcontractEstimateRevisionRequested failed: ${error.message}`);
  }
}

/**
 * Sends a notification to JE when a subcontract estimate is rejected by ZO or HO.
 * @param {object} estimate - The subcontract estimate record
 * @param {string} actorMobile - Mobile number of rejecting actor
 * @param {string|null} remarks - Rejection remarks
 */
async function notifyJeSubcontractEstimateRejected(estimate, actorMobile, remarks = null) {
  if (process.env.NODE_ENV === 'test' || process.env.TELEGRAM_MODE === 'disabled') {
    return;
  }
  try {
    const recipients = await getJeUsersForWorkOrder(estimate?.work_order_no, estimate?.je_user_id || estimate?.created_by);
    if (!recipients.length) {
      console.warn(`[SUBCONTRACT ESTIMATE ALERTS] No JE recipients found with telegram_chat_id for WO ${estimate?.work_order_no}`);
      return;
    }

    let siteDetails = 'N/A';
    if (estimate?.work_order_no) {
      const { data: project } = await supabase
        .from('projects_master')
        .select('site_details')
        .eq('work_order_no', estimate.work_order_no)
        .maybeSingle();
      if (project?.site_details) {
        siteDetails = project.site_details;
      }
    }

    const isHo = estimate?.estimate_status === 'Rejected by HO';
    const rejectedByRole = isHo ? 'Head Office' : 'Zonal Office';
    const actorName = await getDisplayName(actorMobile || (isHo ? estimate?.ho_approved_by : estimate?.zo_approved_by));
    const effectiveRemarks = remarks || (isHo ? estimate?.ho_remarks : estimate?.zo_remarks) || 'No remarks provided.';
    const revision = estimate?.estimate_revision ?? 0;

    let messageText =
      `❌ <b>Subcontract Estimate Rejected</b>\n\n` +
      `<b>Work Order:</b> ${escapeHtml(estimate?.work_order_no || 'N/A')}\n` +
      `<b>Site Details:</b> ${escapeHtml(siteDetails)}\n` +
      `<b>Revision:</b> ${revision}\n` +
      `<b>Amount:</b> ₹${fmtInr(estimate?.estimate_amount)}\n` +
      `<b>Rejected By:</b> ${escapeHtml(actorName)} (${rejectedByRole})\n` +
      `<b>Remarks/Reason:</b> ${escapeHtml(effectiveRemarks)}\n\n` +
      `Your subcontract estimate has been rejected. Please review on the IDBP dashboard.`;

    await broadcastTelegram(recipients, messageText, '[SUBCONTRACT ESTIMATE ALERTS]');
  } catch (error) {
    console.error(`[SUBCONTRACT ESTIMATE ALERTS] notifyJeSubcontractEstimateRejected failed: ${error.message}`);
  }
}

/**
 * Sends a notification to JE when a subcontract estimate is reopened by HO.
 * @param {object} estimate - The subcontract estimate record
 * @param {string} actorMobile - Mobile number of reopening actor
 * @param {string|null} remarks - Reopen remarks
 */
async function notifyJeSubcontractEstimateReopened(estimate, actorMobile, remarks = null) {
  if (process.env.NODE_ENV === 'test' || process.env.TELEGRAM_MODE === 'disabled') {
    return;
  }
  try {
    const recipients = await getJeUsersForWorkOrder(estimate?.work_order_no, estimate?.je_user_id || estimate?.created_by);
    if (!recipients.length) {
      console.warn(`[SUBCONTRACT ESTIMATE ALERTS] No JE recipients found with telegram_chat_id for WO ${estimate?.work_order_no}`);
      return;
    }

    let siteDetails = 'N/A';
    if (estimate?.work_order_no) {
      const { data: project } = await supabase
        .from('projects_master')
        .select('site_details')
        .eq('work_order_no', estimate.work_order_no)
        .maybeSingle();
      if (project?.site_details) {
        siteDetails = project.site_details;
      }
    }

    const actorName = await getDisplayName(actorMobile);
    const revision = estimate?.estimate_revision ?? 0;

    let roleTag = 'ZO';
    let roleLabel = 'Zonal Office';
    const { data: actorUser } = await supabase
      .from('authorised_users')
      .select('role')
      .eq('mobile_number', actorMobile)
      .maybeSingle();
    if (actorUser?.role === 'admin') {
      roleTag = 'Admin';
      roleLabel = 'Administrator';
    }

    let messageText =
      `🔄 <b>Subcontract Estimate Reopened (${roleTag})</b>\n\n` +
      `<b>Work Order:</b> ${escapeHtml(estimate?.work_order_no || 'N/A')}\n` +
      `<b>Site Details:</b> ${escapeHtml(siteDetails)}\n` +
      `<b>Revision:</b> ${revision}\n` +
      `<b>Reopened By:</b> ${escapeHtml(actorName)} (${roleLabel})\n`;

    if (remarks && remarks.trim()) {
      messageText += `<b>${roleTag} Remarks:</b> ${escapeHtml(remarks.trim())}\n`;
    }
    messageText += `\nYour subcontract estimate has been reopened by ${roleLabel}. Please review and prepare the revised subcontract estimate on the IDBP dashboard.`;

    await broadcastTelegram(recipients, messageText, '[SUBCONTRACT ESTIMATE ALERTS]');
  } catch (error) {
    console.error(`[SUBCONTRACT ESTIMATE ALERTS] notifyJeSubcontractEstimateReopened failed: ${error.message}`);
  }
}

async function notifyHoSelfServiceLeaveSubmitted(employee, leave) {
  if (process.env.NODE_ENV === 'test' || process.env.TELEGRAM_MODE === 'disabled') return;

  const recipients = await getActiveHoTelegramRecipients();
  const dates = leave.from_date === leave.to_date
    ? leave.from_date
    : `${leave.from_date} to ${leave.to_date}`;
  const message = [
    '<b>New self-service leave request</b>',
    `<b>Employee:</b> ${escapeHtml(employee.employee_name)} (${escapeHtml(employee.employee_code)})`,
    `<b>Department:</b> ${escapeHtml(employee.department)}`,
    `<b>Leave:</b> ${escapeHtml(leave.leave_type)}`,
    `<b>Dates:</b> ${escapeHtml(dates)}`,
    'Review the pending request in the ERP Staff Leave Queue.'
  ].join('\n');

  await broadcastTelegram(recipients, message, '[SELF-SERVICE LEAVE]');
}

module.exports = {
  notifyHoSelfServiceLeaveSubmitted,
  escapeHtml,
  sendOtp,
  startPolling,
  processWebhookUpdate,
  registerWebhook,
  notifyZoEstimateSubmitted,
  notifyHoEstimateApproved,
  notifyJeEstimateZoApproved,
  notifyJeEstimateRejected,
  zo_balances_reconcile: () => { }, // placeholder if needed
  notifyZoFundRequestApproved,
  notifyJeRevisionRequested,
  notifyAccountsFundRequestSubmitted,
  notifyZoFundRequestHeld,
  notifyZoRequisitionSubmitted,
  notifyHoRequisitionSubmitted,
  notifyJeRequisitionActed,
  notifyZoAndHoRequisitionActed,
  notifyZoAndHoBackdatedProgressSubmitted,
  notifyJeProgressActed,
  notifyAllEstimateFinalApproved,
  notifyZoExcessReturnRequested,
  notifyHoExcessReturnAccepted,
  notifyHoExcessReturnRejected,
  notifyHoExcessReturnModified,
  notifyBreakRequestSubmitted,
  notifyBreakZoActed,
  notifyBreakHoApproved,
  notifyBreakReopenRequested,
  notifyBreakStatusChanged,
  notifyHoAcctSheetSubmitted,
  notifyAcctSheetReviewComplete,
  buildReviewCompleteMessage,
  notifyHoAcctItemResubmitted,
  notifyAcctBankBalanceInsufficient,
  notifyAcctBulkNeftExported,
  notifyAcctBankBalanceAdjusted,
  getZoUsersForWorkOrder,
  getJeUsersForWorkOrder,
  notifyZoSubcontractEstimateSubmitted,
  notifyHoSubcontractEstimateApproved,
  notifyJeSubcontractEstimateZoApproved,
  notifyAllSubcontractEstimateFinalApproved,
  notifyJeSubcontractEstimateRevisionRequested,
  notifyJeSubcontractEstimateRejected,
  notifyJeSubcontractEstimateReopened
};

