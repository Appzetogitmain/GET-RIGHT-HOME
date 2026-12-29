import axios from 'axios';

const DEFAULT_BASE_URL = 'https://cloud.smsindiahub.in';
const SMS_PATH = '/vendorsms/pushsms.aspx';

class SMSIndiaHubService {
  // SMS_INDIA_HUB_URL points at the Cloudflare Worker relay when the server
  // cannot reach SMS India Hub directly. Read per call so .env is loaded.
  getSmsUrl() {
    const baseUrl = String(process.env.SMS_INDIA_HUB_URL || '').trim() || DEFAULT_BASE_URL;
    return new URL(SMS_PATH, baseUrl);
  }

  getCredentials() {
    return {
      apiKey: (process.env.SMSINDIAHUB_API_KEY || '').trim(),
      user: (process.env.SMSINDIAHUB_USER || '').trim(),
      password: (process.env.SMSINDIAHUB_PASSWORD || '').trim(),
      senderId: (process.env.SMSINDIAHUB_SENDER_ID || 'BGADEC').trim(),
      dltTemplateId: (process.env.SMSINDIAHUB_DLT_TE_ID || '1007282516644508833').trim(),
      appName: (process.env.SMS_APP_NAME || 'Get Right Home').trim(),
      peId: (process.env.SMSINDIAHUB_PE_ID || '').trim()
    };
  }

  normalizePhoneNumber(phone) {
    if (!phone) return '';
    return `91${String(phone).replace(/\D/g, '').slice(-10)}`;
  }

  /**
   * Send OTP using DLT approved template:
   * "Welcome to the {#var#} powered by Appzeto.Your OTP for registration is {#var#}.BGADEC"
   * DLT Template ID: 1007282516644508833
   * Sender ID: BGADEC
   */
  async sendOTP(phone, otp, purpose = 'registration') {
    const creds = this.getCredentials();
    const appName = creds.appName || 'Get Right Home';

    // Exact match for approved DLT template:
    const message = `Welcome to the ${appName} powered by Appzeto.Your OTP for registration is ${otp}.BGADEC`;
    return this.sendSMS(phone, message, creds.dltTemplateId);
  }

  async sendSMS(phone, message, templateId = null) {
    const creds = this.getCredentials();
    const apiKey = creds.apiKey;
    const senderId = creds.senderId || 'BGADEC';
    const dltId = (templateId || creds.dltTemplateId || '1007282516644508833').trim();

    if (!apiKey && !creds.user) {
      console.warn('⚠️ [SMSIndiaHub] Missing SMSINDIAHUB_API_KEY in environment variables. SMS NOT SENT.');
      return { success: false, error: 'Missing API Key in environment variables' };
    }

    const normalizedPhone = this.normalizePhoneNumber(phone);
    if (!normalizedPhone || normalizedPhone.length < 12) {
      console.warn('⚠️ [SMSIndiaHub] Invalid phone number. SMS NOT SENT.');
      return { success: false, error: 'Invalid phone number format' };
    }

    // One request only: retrying after a timeout could send the SMS twice.
    // Never log the URL or the error object; both contain the API key and OTP.
    const last4 = normalizedPhone.slice(-4);
    try {
      const params = new URLSearchParams({
        msisdn: normalizedPhone,
        sid: senderId,
        msg: message,
        fl: '0',
        dc: '0',
        gwid: '2'
      });

      if (apiKey) {
        params.append('APIKey', apiKey);
        params.append('password', apiKey);
      }
      if (creds.user) {
        params.append('user', creds.user);
      }
      if (creds.password) {
        params.append('password', creds.password);
      }
      if (dltId) {
        params.append('templateid', dltId);
        params.append('TemplateID', dltId);
      }

      const url = this.getSmsUrl();
      url.search = params.toString();

      const response = await axios.get(url.toString(), {
        headers: { 'User-Agent': 'GetRightHome/1.0' },
        timeout: 15000
      });

      const result = this.parseResponse(response.data);
      if (this.isSuccess(result)) {
        console.log(`✅ [SMSIndiaHub] SMS accepted for ******${last4}`);
        return { success: true, response: result };
      }

      const error = `SMS not accepted: HTTP ${response.status}, code ${result.ErrorCode || 'none'}`;
      console.error(`❌ [SMSIndiaHub] ${error} (******${last4})`);
      return { success: false, error };
    } catch (err) {
      const error = `SMS request failed: ${err.response ? `HTTP ${err.response.status}` : err.code || 'unknown error'}`;
      console.error(`❌ [SMSIndiaHub] ${error} (******${last4})`);
      return { success: false, error };
    }
  }

  parseResponse(data) {
    if (typeof data === 'string') {
      try {
        return JSON.parse(data);
      } catch {
        return { raw: data };
      }
    }
    return data || {};
  }

  // SMS India Hub answers HTTP 200 even when it refuses; only "000" is accepted.
  isSuccess(resp) {
    return resp?.ErrorCode === '000';
  }
}

export default new SMSIndiaHubService();
