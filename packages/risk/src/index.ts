import { appConfig } from "@mvp/config";
import type { EvidencePack, OrderPlan, RiskDecision, SignalInput } from "@mvp/domain";

function pushUnique(reasons: string[], reason: string) {
  if (!reasons.includes(reason)) {
    reasons.push(reason);
  }
}

function round(value: number) {
  return Math.round(value * 100) / 100;
}

function hasShortPosition(evidencePack: EvidencePack) {
  return evidencePack.position?.side === "short" && Math.abs(evidencePack.position.qty) > 0;
}

function hasOppositeOpenOrders(orderPlan: OrderPlan, evidencePack: EvidencePack) {
  return evidencePack.recentOrders.filter((order) => order.side !== orderPlan.side);
}

function hasSameSideOpenOrders(orderPlan: OrderPlan, evidencePack: EvidencePack) {
  return evidencePack.recentOrders.filter((order) => order.side === orderPlan.side);
}

function resolveLiveApprovalMode(signal: SignalInput, blocked: boolean) {
  if (signal.mode !== "live" || blocked) {
    return {
      requiresApproval: false,
      approvalMode: "none" as const
    };
  }

  const policyAutoApproved =
    signal.origin === "auto_entry" && signal.approvalStrategy === "policy";

  if (policyAutoApproved) {
    return {
      requiresApproval: false,
      approvalMode: "policy" as const
    };
  }

  if (appConfig.requireApprovalForLive) {
    return {
      requiresApproval: true,
      approvalMode: "manual" as const
    };
  }

  return {
    requiresApproval: false,
    approvalMode: "none" as const
  };
}

export function evaluateRisk(
  signal: SignalInput,
  orderPlan: OrderPlan,
  evidencePack: EvidencePack
): RiskDecision {
  const reasons: string[] = [];
  let finalNotionalUsd = orderPlan.notionalUsd;
  let blocked = false;
  const coverRequested = orderPlan.action === "buy_to_cover";
  const openShortRequested = orderPlan.action === "sell_to_open";

  if (orderPlan.action === "no_trade") {
    pushUnique(
      reasons,
      "The decision layer concluded that no short workflow is currently executable."
    );

    if (signal.mode === "analysis") {
      return {
        approved: true,
        requiresApproval: false,
        approvalMode: "none",
        executionMode: signal.mode,
        executionAction: "no_trade",
        finalNotionalUsd: 0,
        reasons,
        blocked: false
      };
    }

    return {
      approved: false,
      requiresApproval: false,
      approvalMode: "none",
      executionMode: signal.mode,
      executionAction: "no_trade",
      finalNotionalUsd: 0,
      reasons,
      blocked: true
    };
  }

  if (!openShortRequested && !coverRequested) {
    blocked = true;
    pushUnique(reasons, "This workflow supports sell_to_open and buy_to_cover only.");
  }

  if (openShortRequested && orderPlan.side !== "sell") {
    blocked = true;
    pushUnique(reasons, "Short entry order plans must submit as sell orders.");
  }

  if (coverRequested && orderPlan.side !== "buy") {
    blocked = true;
    pushUnique(reasons, "Short cover order plans must submit as buy orders.");
  }

  if (finalNotionalUsd > appConfig.maxOrderNotionalUsd) {
    finalNotionalUsd = appConfig.maxOrderNotionalUsd;
    pushUnique(
      reasons,
      `Order notional exceeded max order cap; resized to $${appConfig.maxOrderNotionalUsd.toFixed(2)}.`
    );
  }

  if (signal.mode === "analysis") {
    return {
      approved: !blocked,
      requiresApproval: false,
      approvalMode: "none",
      executionMode: signal.mode,
      executionAction: orderPlan.action,
      finalNotionalUsd: blocked ? 0 : finalNotionalUsd,
      reasons,
      blocked
    };
  }

  const account = evidencePack.account;
  if (account == null) {
    blocked = true;
    pushUnique(reasons, "No Alpaca account snapshot is available for live or paper execution.");
  } else {
    if (account.tradingBlocked) {
      blocked = true;
      pushUnique(reasons, "Alpaca reports the account as trading_blocked.");
    }
    if (account.accountBlocked) {
      blocked = true;
      pushUnique(reasons, "Alpaca reports the account as account_blocked.");
    }
    if (!coverRequested && account.equity < appConfig.minShortEquityUsd) {
      blocked = true;
      pushUnique(
        reasons,
        `Observed equity is below the configured short-selling minimum of $${appConfig.minShortEquityUsd.toFixed(2)}.`
      );
    }
    if (
      !coverRequested &&
      account.equity < 25_000 &&
      signal.horizon === "intraday" &&
      (account.daytradeCount ?? 0) >= 3
    ) {
      blocked = true;
      pushUnique(
        reasons,
        "Opening another intraday short risks Alpaca PDT protection because the account is under $25,000 with 3 or more recent day trades."
      );
    }
    if (
      coverRequested &&
      account.equity < 25_000 &&
      signal.horizon === "intraday" &&
      (account.daytradeCount ?? 0) >= 3
    ) {
      pushUnique(
        reasons,
        "PDT caution: a same-day buy_to_cover may still be blocked by Alpaca if it creates a fourth day trade."
      );
    }
  }

  const asset = evidencePack.asset;
  if (asset == null) {
    blocked = true;
    pushUnique(reasons, `No Alpaca asset snapshot is available for ${orderPlan.symbol}.`);
  } else {
    if (!asset.tradable) {
      blocked = true;
      pushUnique(reasons, `${orderPlan.symbol} is not marked tradable by Alpaca.`);
    }
    if (asset.status.toLowerCase() !== "active") {
      blocked = true;
      pushUnique(reasons, `${orderPlan.symbol} is not active on Alpaca.`);
    }
    if (!coverRequested && !asset.marginable) {
      blocked = true;
      pushUnique(reasons, `${orderPlan.symbol} is not marked marginable by Alpaca.`);
    }
  }

  if (openShortRequested && !evidencePack.borrow?.eligibleToShort) {
    blocked = true;
    pushUnique(
      reasons,
      "This symbol is not currently eligible for a short entry because it is not both shortable and easy to borrow."
    );
  }

  if (coverRequested && !hasShortPosition(evidencePack)) {
    blocked = true;
    pushUnique(
      reasons,
      "A buy_to_cover order requires an existing short position in the symbol."
    );
  }

  if (openShortRequested && evidencePack.position?.qty && evidencePack.position.qty !== 0) {
    blocked = true;
    pushUnique(
      reasons,
      "This workflow will not stack into an existing position; manage or close the current position first."
    );
  }

  const sameSideOrders = hasSameSideOpenOrders(orderPlan, evidencePack);
  const oppositeSideOrders = hasOppositeOpenOrders(orderPlan, evidencePack);

  if (sameSideOrders.length > 0) {
    blocked = true;
    pushUnique(
      reasons,
      `${sameSideOrders.length} same-side open broker order(s) already exist for ${orderPlan.symbol}; replace or cancel them instead of submitting a duplicate order.`
    );
  }

  if (oppositeSideOrders.length > 0) {
    blocked = true;
    pushUnique(
      reasons,
      `${oppositeSideOrders.length} opposite-side open broker order(s) already exist for ${orderPlan.symbol}; this can trigger Alpaca wash-trade protection.`
    );
  }

  if (evidencePack.clock?.isOpen === false && !orderPlan.extendedHours) {
    blocked = true;
    pushUnique(reasons, "Market is closed and the order plan is not extended-hours eligible.");
  }

  if (evidencePack.latency?.freshEnough === false) {
    blocked = true;
    pushUnique(reasons, "Latest quote is too stale for the configured latency profile.");
  }

  if (evidencePack.latency?.spreadWithinTolerance === false) {
    blocked = true;
    pushUnique(reasons, "Observed spread is wider than the configured execution tolerance.");
  }

  if (orderPlan.orderType === "limit" && orderPlan.limitPrice == null) {
    blocked = true;
    pushUnique(reasons, "Limit orders require a limit price.");
  }

  if (
    orderPlan.extendedHours &&
    !(
      orderPlan.orderType === "limit" &&
      (orderPlan.timeInForce === "day" || orderPlan.timeInForce === "gtc")
    )
  ) {
    blocked = true;
    pushUnique(
      reasons,
      "Extended-hours orders must be limit orders with DAY or GTC time-in-force."
    );
  }

  const askSideReference =
    evidencePack.quote?.askPrice ??
    evidencePack.quote?.lastTradePrice ??
    evidencePack.latestPrice ??
    null;
  const executablePrice =
    orderPlan.orderType === "limit" ? orderPlan.limitPrice ?? null : askSideReference;

  if (executablePrice == null || executablePrice <= 0) {
    blocked = true;
    pushUnique(reasons, "Cannot prepare this order without a usable executable price reference.");
  } else if (coverRequested) {
    if (finalNotionalUsd < executablePrice) {
      blocked = true;
      pushUnique(
        reasons,
        "Requested buy_to_cover notional is too small to represent one whole share."
      );
    }

    const currentShortQty = Math.abs(evidencePack.position?.qty ?? 0);
    const rawQty = Math.floor(finalNotionalUsd / executablePrice);
    const coverQty = Math.min(currentShortQty, rawQty);
    if (coverQty <= 0) {
      blocked = true;
      pushUnique(reasons, "Buy-to-cover orders must resolve to at least one whole share.");
    }
  } else {
    if (finalNotionalUsd < executablePrice) {
      blocked = true;
      pushUnique(
        reasons,
        "Requested short sell notional is too small to represent one whole share."
      );
    }

    const wholeShareQty = Math.floor(finalNotionalUsd / executablePrice);
    if (wholeShareQty <= 0) {
      blocked = true;
      pushUnique(reasons, "Short entries must resolve to at least one whole share.");
    } else {
      const shortBuyingPowerValue = round(
        wholeShareQty *
          Math.max(
            orderPlan.orderType === "limit" ? orderPlan.limitPrice ?? 0 : 0,
            requireFinite(askSideReference) * (1 + appConfig.shortMarketBufferPct)
          )
      );

      if (account && shortBuyingPowerValue > account.buyingPower) {
        blocked = true;
        pushUnique(
          reasons,
          `Estimated short exposure of $${shortBuyingPowerValue.toFixed(2)} exceeds observed Alpaca buying power.`
        );
      }

      if (account?.multiplier === 4 && account.daytradingBuyingPower != null) {
        if (shortBuyingPowerValue > account.daytradingBuyingPower) {
          blocked = true;
          pushUnique(
            reasons,
            `Estimated short exposure exceeds observed Alpaca daytrading buying power of $${account.daytradingBuyingPower.toFixed(2)}.`
          );
        }
      }

      if (account && shortBuyingPowerValue > account.equity * 6) {
        blocked = true;
        pushUnique(
          reasons,
          "Estimated short exposure breaches Alpaca's 600% equity/order ratio protection threshold."
        );
      }

      if (shortBuyingPowerValue > appConfig.maxPositionNotionalUsd) {
        blocked = true;
        pushUnique(
          reasons,
          `Estimated short exposure exceeds the configured max position cap of $${appConfig.maxPositionNotionalUsd.toFixed(2)}.`
        );
      }
    }
  }

  const liveApproval = resolveLiveApprovalMode(signal, blocked);

  if (liveApproval.approvalMode === "manual") {
    pushUnique(reasons, "Live execution requires explicit approval.");
  }

  if (liveApproval.approvalMode === "policy") {
    pushUnique(
      reasons,
      "Controlled auto-entry policy is allowed to submit this live short automatically once all safety gates pass."
    );
  }

  return {
    approved: !blocked,
    requiresApproval: liveApproval.requiresApproval,
    approvalMode: liveApproval.approvalMode,
    executionMode: signal.mode,
    executionAction: orderPlan.action,
    finalNotionalUsd: blocked ? 0 : finalNotionalUsd,
    reasons,
    blocked
  };
}

function requireFinite(value: number | null | undefined) {
  if (value == null || !Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return value;
}
