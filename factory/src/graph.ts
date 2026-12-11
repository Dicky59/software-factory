import { END, START, StateGraph } from "@langchain/langgraph";
import { disableTracing } from "./tracing.ts";
import type { Deps } from "./deps.ts";
import { makeFailNode } from "./nodes/fail.ts";
import { makeImplementNode } from "./nodes/implement.ts";
import { makePlanNode } from "./nodes/plan.ts";
import { makePublishNode } from "./nodes/publish.ts";
import { makeReviewNode } from "./nodes/review.ts";
import { makeVerifyNode } from "./nodes/verify.ts";
import { afterImplement, afterPlan, afterReview, afterVerify } from "./routing.ts";
import { initialState, State, type FactoryState, type Issue } from "./state.ts";

/** Node ids differ from the state fields of the same name (plan, verify, review), which LangGraph forbids.
 * plan, then up to LIMITS.maxAttempts times implement, verify, review; plus publish or fail. */
const RECURSION_LIMIT = 30;

export function buildGraph(deps: Deps) {
  disableTracing();
  return new StateGraph(State)
    .addNode("planning", makePlanNode(deps))
    .addNode("implement", makeImplementNode(deps))
    .addNode("verification", makeVerifyNode(deps))
    .addNode("reviewing", makeReviewNode(deps))
    .addNode("publish", makePublishNode(deps))
    .addNode("fail", makeFailNode(deps))
    .addEdge(START, "planning")
    .addConditionalEdges("planning", afterPlan)
    .addConditionalEdges("implement", afterImplement)
    .addConditionalEdges("verification", afterVerify)
    .addConditionalEdges("reviewing", afterReview)
    .addEdge("publish", END)
    .addEdge("fail", END)
    .compile();
}

export async function runIssue(issue: Issue, deps: Deps): Promise<FactoryState> {
  return buildGraph(deps).invoke(initialState(issue), { recursionLimit: RECURSION_LIMIT });
}
