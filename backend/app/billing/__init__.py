"""Plans, subscriptions and payments. Typical use in your routers:

    from app.billing import current_plan, ensure_limit, require_feature

    @router.post("/reports/pdf", dependencies=[Depends(require_feature("export"))])
    async def export_pdf(...): ...

    plan = await current_plan(db, user)
    ensure_limit(plan, "projects", used=await count_projects(db, user))   # 402 when over the quota
"""
from .plans import FREE, PLANS, Plan, get_plan
from .service import current_plan, effective_plan, ensure_limit, require_feature

__all__ = ["FREE", "PLANS", "Plan", "get_plan", "current_plan", "effective_plan", "ensure_limit", "require_feature"]
