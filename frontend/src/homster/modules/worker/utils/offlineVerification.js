// Cached copy of the worker's verification state (admin approval + office
// verification), kept inside `workerData` so route guards can redirect without
// waiting for the network.
export const VERIFICATION_PENDING_PATH = '/worker/verification-pending';

const readWorkerData = () => {
  try {
    return JSON.parse(localStorage.getItem('workerData') || sessionStorage.getItem('workerData') || 'null');
  } catch {
    return null;
  }
};

const writeWorkerData = (patch) => {
  try {
    const store = localStorage.getItem('workerData') ? localStorage : (sessionStorage.getItem('workerData') ? sessionStorage : localStorage);
    const data = readWorkerData() || {};
    store.setItem('workerData', JSON.stringify({ ...data, ...patch }));
  } catch {
    // Storage can be unavailable in restricted webviews; the server still enforces the rule.
  }
};

export const isOfflineVerificationPendingCached = () =>
  readWorkerData()?.offlineVerificationStatus === 'pending';

// True while the worker must stay on the verification status screen: the admin
// has not approved the registration yet (or rejected it), or the office
// verification is still pending. A missing approvalStatus (older cached data)
// counts as approved, so existing sessions are never locked out by mistake.
export const isVerificationGateCached = () => {
  const data = readWorkerData();
  if (!data) return false;
  const approval = data.approvalStatus;
  if (approval && approval !== 'approved') return true;
  return data.offlineVerificationStatus === 'pending';
};

export const setCachedOfflineVerificationStatus = (status) => {
  writeWorkerData({ offlineVerificationStatus: status || null });
};

export const setCachedVerificationState = ({ approvalStatus, offlineVerificationStatus }) => {
  const patch = { offlineVerificationStatus: offlineVerificationStatus || null };
  if (approvalStatus) patch.approvalStatus = approvalStatus;
  writeWorkerData(patch);
};
