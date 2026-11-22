function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

const TIME_PERIOD_ORDER = {
  morning: 0,
  noon: 1,
  evening: 2
};

export function shouldAdvanceDayForEarlierTimePeriod(currentPeriod = "", nextPeriod = "") {
  const currentOrder = TIME_PERIOD_ORDER[currentPeriod];
  const nextOrder = TIME_PERIOD_ORDER[nextPeriod];
  return Number.isInteger(currentOrder) &&
    Number.isInteger(nextOrder) &&
    nextOrder < currentOrder;
}

export function resolveForwardDayNumber(currentDayNumber = 1, requestedDayNumber = 1) {
  const current = Math.max(1, Math.floor(Number(currentDayNumber) || 1));
  const requested = Math.max(1, Math.floor(Number(requestedDayNumber) || 1));
  return requested < current ? current + 1 : requested;
}

export function mergeTimeTrackingProgress(current = {}, historical = {}, updatedAt = "") {
  if (!isObject(historical)) {
    return { ...current };
  }
  return {
    ...historical,
    enabled: current.enabled,
    autoPeriod: {
      ...(current.autoPeriod || {}),
      turnsSinceChange: historical.autoPeriod?.turnsSinceChange ?? 0
    },
    startPoint: current.startPoint || null,
    config: current.config,
    updatedAt
  };
}

export function buildResetTimeTrackingProgress(defaultState = {}, current = {}, updatedAt = "") {
  const startPoint = isObject(current.startPoint) ? current.startPoint : null;
  return {
    ...defaultState,
    ...(startPoint || {}),
    enabled: current.enabled,
    autoPeriod: {
      ...(current.autoPeriod || {}),
      turnsSinceChange: 0
    },
    startPoint,
    config: current.config,
    pendingTransition: null,
    updatedAt
  };
}

export function mergeActiveRoleRuntimeState(current = {}, historical = {}, activeRoleCardId = "") {
  const merged = { ...current };
  if (!activeRoleCardId) {
    return merged;
  }
  if (Object.prototype.hasOwnProperty.call(historical, activeRoleCardId)) {
    merged[activeRoleCardId] = historical[activeRoleCardId];
  } else {
    delete merged[activeRoleCardId];
  }
  return merged;
}
