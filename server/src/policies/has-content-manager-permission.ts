import { CONTENT_MANAGER_ACTIONS, isApiContentTypeUid, type ContentManagerAction } from '../utils/validate';

type PolicyContext = {
  request?: { body?: { contentType?: unknown } };
  state?: { userAbility?: { can?: (action: string, subject?: string) => boolean } };
};

type PolicyConfig = {
  action?: ContentManagerAction;
};

const hasContentManagerPermission = (policyContext: PolicyContext, config: PolicyConfig = {}) => {
  const uid = policyContext.request?.body?.contentType;
  if (!isApiContentTypeUid(uid)) {
    return false;
  }

  const actionName = config.action === 'update' ? 'update' : 'read';
  const ability = policyContext.state?.userAbility;
  if (!ability || typeof ability.can !== 'function') {
    return false;
  }

  return Boolean(ability.can(CONTENT_MANAGER_ACTIONS[actionName], uid));
};

export default hasContentManagerPermission;
