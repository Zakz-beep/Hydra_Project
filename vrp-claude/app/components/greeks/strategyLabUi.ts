export const field='min-w-0 rounded-md border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 disabled:cursor-not-allowed disabled:opacity-40';
export const panel='min-w-0 rounded-lg border border-zinc-800 bg-zinc-950/60';
export const colors=['#22d3ee','#fbbf24','#a3e635','#fb7185'];
export const fmt=(n:number|null|undefined,digits=2)=>n==null?'—':n.toLocaleString('en-US',{maximumFractionDigits:digits});
export const usd=(n:number|null|undefined)=>n==null?'—':`${n<0?'-':''}$${fmt(Math.abs(n))}`;
