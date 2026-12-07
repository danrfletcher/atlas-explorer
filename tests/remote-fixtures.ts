import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { TephraCallResult } from "../src/tephra-client";

const DIR = join(__dirname, "fixtures", "tephra-remote");

/** One part-3 fixture, copied from a `sample` block of Tephra's docs/ARCHITECTURE.md. */
export function fixture(name: string): Record<string, any> {
	return JSON.parse(readFileSync(join(DIR, `${name}.json`), "utf8"));
}

/** What `TephraConnection.call` gives for a fixture's `response`: its result, or its refusal as an rpc error. */
export function answerOf(name: string): TephraCallResult {
	const { response } = fixture(name);
	if (response?.error) {
		const { code, message, data } = response.error;
		return { ok: false, error: { kind: "rpc", message: `Tephra error: ${message}`, code, ...(data ? { data } : {}) } };
	}
	return { ok: true, result: response.result };
}

export const networkDown: TephraCallResult = { ok: false, error: { kind: "network", message: "Tephra is unreachable" } };

export interface Call {
	method: string;
	params: any;
}

/** A caller that answers each method from `answers` (a value, or a function of the params), and records every call. */
export function recordingCaller(answers: Record<string, TephraCallResult | ((params: any) => TephraCallResult | Promise<TephraCallResult>)>) {
	const calls: Call[] = [];
	return {
		calls,
		call: async (method: string, params?: unknown): Promise<TephraCallResult> => {
			calls.push({ method, params });
			const answer = answers[method];
			if (answer === undefined) throw new Error(`unexpected call ${method}`);
			return typeof answer === "function" ? answer(params) : answer;
		},
	};
}
