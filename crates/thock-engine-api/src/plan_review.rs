//! 计划预览与人工审批的最小类型化契约（PRD §4）。
//!
//! 审批事实源是 `plan_reviews` 表与后端注册表里停住的原生回复上下文；
//! CLI transcript 与 session_messages 搜索索引都不承担审批语义。前端只提交
//! `planId + expectedRevision + decision + 可选反馈`，原生 RPC 方法、路径与
//! 回复上下文永不离开后端。
//!
//! 状态机（审批）：
//! `draft → awaiting_review → submitting → approved | changes_requested | deferred`
//! 另加终态 `cancelled | expired | superseded`。`deferred`（暂不执行）不是
//! 终态：原生等待点仍然停着，用户可以回到同一会话继续审批（deferred 与
//! awaiting_review 都允许提交）。
//!
//! 执行状态另记：`not_started / starting / running / completed / failed /
//! unknown`。approved ≠ 执行成功；写管道成功也不是远端已执行的证据——
//! 失联只许标 unknown 并先核对上游，禁止盲目重发（五引擎均无幂等批准键，
//! 见 p0-evidence-plan-approval-2026-09-24.md §跨引擎约束 6）。

use serde::{Deserialize, Serialize};
use serde_json::Value;

/// 计划审批能力声明（PRD §4.1：是否支持、证据、reviewKind、限制说明）。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum PlanApproval {
    /// 类型化人工审批主干已接通（P3+ 适配器逐引擎声明）。
    Typed {
        #[serde(rename = "reviewKind")]
        review_kind: PlanReviewKind,
        /// transport/version 校验证据（来源 + 版本）。
        evidence: &'static str,
        /// 用户可见的限制说明。
        limitations: &'static str,
    },
    /// 引擎自身的原生计划入口，保持既有行为（claude/kimi/agy/opencode）；
    /// 不经过本审批主干，也不在本轮迁移范围。
    Legacy,
    /// 没有可验证的人工计划审批路径：显式计划请求必须在发送前受控拒绝，
    /// 禁止经 resolve_permission 静默回退或自动批准参数降级启动。
    Unavailable { reason: &'static str },
}

/// 两种原生生命周期（PRD §4.3）。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PlanReviewKind {
    /// 原生请求真实暂停执行，等待客户端按原生格式回答（OMP/DSH/Grok/Qoder）。
    NativeRequest,
    /// 计划轮次正常结束后由客户端仲裁；批准 = 原子创建一次执行 turn（Codex）。
    NextTurn,
}

impl PlanReviewKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::NativeRequest => "native_request",
            Self::NextTurn => "next_turn",
        }
    }
    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "native_request" => Some(Self::NativeRequest),
            "next_turn" => Some(Self::NextTurn),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PlanStatus {
    Draft,
    AwaitingReview,
    Submitting,
    Approved,
    ChangesRequested,
    Deferred,
    Cancelled,
    Expired,
    Superseded,
}

impl PlanStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Draft => "draft",
            Self::AwaitingReview => "awaiting_review",
            Self::Submitting => "submitting",
            Self::Approved => "approved",
            Self::ChangesRequested => "changes_requested",
            Self::Deferred => "deferred",
            Self::Cancelled => "cancelled",
            Self::Expired => "expired",
            Self::Superseded => "superseded",
        }
    }
    pub fn parse(s: &str) -> Option<Self> {
        Some(match s {
            "draft" => Self::Draft,
            "awaiting_review" => Self::AwaitingReview,
            "submitting" => Self::Submitting,
            "approved" => Self::Approved,
            "changes_requested" => Self::ChangesRequested,
            "deferred" => Self::Deferred,
            "cancelled" => Self::Cancelled,
            "expired" => Self::Expired,
            "superseded" => Self::Superseded,
            _ => return None,
        })
    }
    /// 提交决策只允许从这两个状态原子抢占：其余状态（含 submitting、
    /// 一切终态）都是冲突。
    pub fn accepts_submission(self) -> bool {
        matches!(self, Self::AwaitingReview | Self::Deferred)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PlanExecution {
    NotStarted,
    Starting,
    Running,
    Completed,
    Failed,
    Unknown,
}

impl PlanExecution {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::NotStarted => "not_started",
            Self::Starting => "starting",
            Self::Running => "running",
            Self::Completed => "completed",
            Self::Failed => "failed",
            Self::Unknown => "unknown",
        }
    }
    pub fn parse(s: &str) -> Option<Self> {
        Some(match s {
            "not_started" => Self::NotStarted,
            "starting" => Self::Starting,
            "running" => Self::Running,
            "completed" => Self::Completed,
            "failed" => Self::Failed,
            "unknown" => Self::Unknown,
            _ => return None,
        })
    }
}

/// 用户决策。前端只提交这个枚举 + 可选反馈文本；批准不携带任何原生参数。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PlanDecision {
    Approve,
    RequestChanges,
    Defer,
}

impl PlanDecision {
    /// 决策生效后的审批状态。
    pub fn settled_status(self) -> PlanStatus {
        match self {
            Self::Approve => PlanStatus::Approved,
            Self::RequestChanges => PlanStatus::ChangesRequested,
            Self::Defer => PlanStatus::Deferred,
        }
    }
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Approve => "approve",
            Self::RequestChanges => "request_changes",
            Self::Defer => "defer",
        }
    }
}

/// 计划审批记录（审批事实源）。身份 = workspace + engine + session +
/// run/turn + planId + revision（PRD §3.3）。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanReview {
    pub plan_id: String,
    pub engine: String,
    pub session_id: String,
    pub workspace_path: String,
    pub run_id: Option<String>,
    pub revision: i64,
    pub title: String,
    /// 用户看到并复制的最终 Markdown；必须与原生最终正文逐字一致。
    pub content: String,
    /// 正文变化检测（非安全哈希；submit 前重核，文件型来源 TOCTOU 限制按
    /// PRD §5-OMP.3 记录在能力声明里）。
    pub content_hash: String,
    /// false = 草稿/来源不确定：任何批准路径都必须拒绝。
    pub complete: bool,
    pub review_kind: PlanReviewKind,
    /// 原生 plan/item ID（引擎自己的标识，原样保存）。
    pub native_plan_id: Option<String>,
    /// 批准将沿用的执行权限快照；批准不得改变它（PRD §1 不变量 4）。
    pub exec_permission: String,
    pub status: PlanStatus,
    pub execution: PlanExecution,
    /// 已落盘的决策意图 {decision, feedback?}；写管道失败/失联时留存。
    pub decision: Option<Value>,
    pub decision_intent_at: Option<i64>,
    /// 原生确认/状态变化落账时间；None = 尚未确认（含 unknown）。
    pub applied_at: Option<i64>,
    pub created_at: i64,
    pub updated_at: i64,
    pub superseded_by: Option<i64>,
}

/// 反馈文本注入原生回复帧:适配器在停车时把帧里需要携带用户反馈的字符串
/// 叶子写成该占位符,发送时替换(如 DSH 的 custom 字段)。无占位符的帧原样
/// 通过;无反馈时占位符替换为空对象 null 语义由适配器决定——DSH 规则是
/// 反馈答案 selected:[] + custom 文本,批准答案绝不携带 custom。
pub const PLAN_FEEDBACK_PLACEHOLDER: &str = "__THOCK_PLAN_FEEDBACK__";

pub fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// 非加密的正文指纹：检测 revision 之间与提交前后的正文变化。不用于安全
/// 绑定（原生文件并发修改的竞态只能由上游不可变 proposal 解决，见 PRD
/// §5-OMP.3），所以标准库 SipHash 足够，不引入新依赖。
pub fn content_hash(content: &str) -> String {
    use std::hash::{Hash, Hasher};
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    content.len().hash(&mut hasher);
    content.hash(&mut hasher);
    format!("{:016x}", hasher.finish())
}
