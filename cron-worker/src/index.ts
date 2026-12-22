export interface Env {
	RUN_NAT: Fetcher;
	CRON_SECRET: string;
}

export default {
	async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
		ctx.waitUntil(
			(async () => {
				const res = await env.RUN_NAT.fetch('https://run-nat.internal/api/sync', {
					method: 'POST',
					headers: {
						authorization: `Bearer ${env.CRON_SECRET}`,
						'content-type': 'application/json'
					}
				});
				const text = await res.text();
				console.log(`[run-nat-cron] status=${res.status} body=${text.slice(0, 300)}`);
			})()
		);
	}
};
