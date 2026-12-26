import { bindings, defineConfig } from "cf/config";

export default defineConfig({
	worker: {
		name: "kaimono-memo",
		compatibilityDate: "2026-06-16",
		entrypoint: "./worker/index.ts",
		observability: {
			enabled: false,
			headSamplingRate: 1,
			logs: {
				enabled: true,
				headSamplingRate: 1,
				persist: true,
				invocationLogs: true,
			},
			traces: {
				enabled: false,
				persist: true,
				headSamplingRate: 1,
			},
		},
		assets: {
			notFoundHandling: "single-page-application",
			runWorkerFirst: [
				"/api/*",
			],
		},
		env: {
			AI_MODEL: bindings.text(process.env.AI_MODEL?.trim() || "@cf/qwen/qwen3.8-27b"),
			DB: bindings.d1({
				name: "kaimono-memo-db",
				id: "b9f133f2-fec1-4a94-af18-58b8da815d1c",
			}),
			AI: bindings.ai({
				dev: {
					remote: true,
				},
			}),
			CHAT_LIMIT: bindings.rateLimit({
				namespace: "1001",
				simple: {
					limit: 12,
					period: 60,
				},
			}),
			ASSETS: bindings.assets(),
		},
	},
});
