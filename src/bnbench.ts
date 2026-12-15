import { parseAbi, type Address } from "viem";

/** BNBench on BNB Smart Chain mainnet. `checkDeployment` re-reads these on chain before any use. */
export const BNBENCH = {
  chainId: 56,
  btcb: "0x7130d2A12B9BCbFAe4f2634d864A1Ee1Ce3Ead9c",
  bridge: "0x903cadD012Bb5E90b4eC159658588246a9cBf52c",
  v1: { launchpad: "0x7D1757654BeF45876aB2005Db83DBA5247a1731C", router: "0xF6e1c14Dc5D6194975D4d403A4b321E4663a198C" },
  v2: { launchpad: "0x2B4Fc9163fef6213eE4d935f9a4633cf09F6A90B", router: "0x6cFd6a90135Cf7575e5C9532B0d307fd0682AFF2" },
} as const satisfies Record<string, unknown>;

export const launchpadAbi = parseAbi(["function isToken(address token) view returns (bool)"]);
export const routerAbi = parseAbi([
  "function launchpad() view returns (address)",
  "function btcb() view returns (address)",
]);
export const routerV1Abi = parseAbi([
  "function buyWithBNB(address token, uint256 minTokensOut, address to) payable returns (uint256 tokensOut)",
]);
export const routerV2Abi = parseAbi([
  "function buyWithBNB(address token, uint256 minTokensOut, address to, address referrer) payable returns (uint256 tokensOut)",
]);
export const erc20Abi = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function approve(address spender, uint256 amount) returns (bool)",
]);
export const bridgeAbi = parseAbi([
  "struct Coin { bool registered; bool enabled; uint64 runeBlock; uint32 runeTx; uint256 unitScale; uint64 nextSeq; }",
  "struct Withdrawal { address user; uint256 amount; bytes32 taprootProgram; uint8 status; bytes32 btcTxid; }",
  "function coins(address token) view returns (Coin)",
  "function limits(address token) view returns (uint256 minWithdrawal, uint256 dailyReleaseCap)",
  "function withdrawals(address token, uint64 seq) view returns (Withdrawal)",
  "function withdrawalFee() view returns (uint256)",
  "function paused() view returns (bool)",
  "function bridgeToRune(address token, uint256 amount, bytes32 taprootProgram) payable returns (uint64 seq)",
  "event WithdrawalRequested(address indexed token, uint64 indexed seq, address indexed user, uint256 amount, bytes32 taprootProgram)",
]);

export const ZERO: Address = "0x0000000000000000000000000000000000000000";
