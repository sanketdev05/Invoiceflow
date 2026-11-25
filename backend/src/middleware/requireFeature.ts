import { NextFunction, Response } from "express";
import { AuthedRequest } from "./auth.js";
import { getWorkspaceEntitlements } from "../services/entitlementService.js";

export function requireFeature(feature: "analytics" | "customBranding" | "multipleUsers" | "teamManagement" | "advancedAnalytics") {
  return async (req: AuthedRequest, res: Response, next: NextFunction) => {
    if (!req.auth) return res.status(401).json({ message: "Authentication required" });
    const entitlements = await getWorkspaceEntitlements(req.auth.workspaceId);
    if (!entitlements.features[feature]) {
      return res.status(403).json({
        message: `Feature locked: ${feature}. Upgrade your plan to access this feature.`,
        planKey: entitlements.planKey
      });
    }
    return next();
  };
}
