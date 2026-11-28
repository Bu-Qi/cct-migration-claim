import { Interface, formatUnits, keccak256, solidityPackedKeccak256 } from './ethers.mjs';

export const contract = '0x6Bbd6E59A884521BEEc4e9b41D1244dAFc979915';
export const root = '0x60834556f18b7949cc8e91f92bc9db698a664fab09d3dd3d88cd5b0f37f63e0c';
export const chainId = 20181205;
export const chainHex = '0x' + chainId.toString(16);
export const explorer = 'https://qkiscan.io';
export const rpcURLs = ['https://rpc1.qkiscan.io', 'https://rpc2.qkiscan.io', 'https://rpc3.qkiscan.io'];

const abi = new Interface([
  'function hasClaimed(address) view returns (bool)',
  'function merkleRoot() view returns (bytes32)',
  'function claim(uint256 amount,bytes32[] proof)',
  'error AlreadyClaimed()',
  'error InvalidProof()',
  'error InsufficientBalance()',
  'error ZeroAmount()',
]);

export function addressOf(value) {
  if (typeof value === 'string' && /^0x[0-9a-f]{40}$/i.test(value.trim())) return value.trim().toLowerCase();
  return null;
}
export const isTransactionHash = (value) => typeof value === 'string' && /^0x[0-9a-f]{64}$/i.test(value);

export function validateAllocation(address, allocation) {
  if (!allocation || typeof allocation.amount !== 'string' || !/^[1-9][0-9]*$/.test(allocation.amount) ||
      !Array.isArray(allocation.proof) || !allocation.proof.every(isTransactionHash)) {
    throw new Error('领取证明格式有误。');
  }
  const amount = BigInt(allocation.amount);
  if (amount >= 2n ** 256n) throw new Error('领取额度超出合约范围。');
  let hash = solidityPackedKeccak256(['address', 'uint256'], [address, amount]);
  for (const item of allocation.proof) {
    const sibling = item.toLowerCase();
    hash = keccak256(hash < sibling ? hash + sibling.slice(2) : sibling + hash.slice(2));
  }
  if (hash !== root) throw new Error('领取证明与合约的 Merkle 根不匹配。');
  return { amount, proof: allocation.proof };
}

export function formatCCT(amount) {
  const [whole, fraction] = formatUnits(amount, 8).split('.');
  const grouped = BigInt(whole).toLocaleString('en-US');
  return fraction === '0' ? grouped : grouped + '.' + fraction;
}

export function claimTransaction(from, { amount, proof }) {
  return { from, to: contract, data: abi.encodeFunctionData('claim', [amount, proof]), value: '0x0' };
}

export async function claimed(request, address) {
  const result = await request('eth_call', [{ to: contract, data: abi.encodeFunctionData('hasClaimed', [address]) }, 'latest']);
  return abi.decodeFunctionResult('hasClaimed', result)[0];
}

export function walletError(error) {
  if (Number(error?.code) === 4001) return '已在钱包中取消操作。';
  const data = [error?.data, error?.data?.data, error?.error?.data, error?.cause?.data].find((value) => typeof value === 'string');
  if (data) {
    try {
      const messages = {
        AlreadyClaimed: '这个地址已领取。',
        InvalidProof: '链上验证未通过，请重新查询领取额度。',
        InsufficientBalance: '领取合约的 CCT 余额不足。',
        ZeroAmount: '此地址的领取额度为零。',
      };
      const parsed = abi.parseError(data);
      if (parsed && messages[parsed.name]) return messages[parsed.name];
    } catch {}
  }
  const message = error?.shortMessage ?? error?.message;
  if (typeof message === 'string' && /insufficient funds/i.test(message)) return '钱包的 QKI 不足以支付 Gas。';
  return typeof message === 'string' ? message.slice(0, 200) : '钱包操作失败，请重试。';
}

export async function readRpc(method, params) {
  for (const url of rpcURLs) {
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        signal: AbortSignal.timeout(4500),
      });
      if (!response.ok) continue;
      const body = await response.json();
      if (!body.error && Object.hasOwn(body, 'result')) return body.result;
    } catch {}
  }
  throw new Error('QKI RPC 暂时不可用。');
}
