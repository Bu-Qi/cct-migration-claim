import {
  addressOf, chainHex, chainId, claimTransaction, claimed, explorer, formatCCT,
  isTransactionHash, readRpc, rpcURLs, validateAllocation, walletError,
} from './chain.mjs';

const element = (id) => document.getElementById(id);
const addressInput = element('address');
const claimButton = element('claim');
const connectButton = element('connect');
const queryButton = element('query');
const txLink = element('tx');
const statusLine = element('status');
let proofList;
const transactions = new Map();
let provider;
let account;
let selected;
let querySequence = 0;
let querying = false;
let connecting = false;
let submitting = false;

function status(message, state = '') {
  statusLine.textContent = message;
  statusLine.dataset.state = state;
}

function render() {
  const pending = selected && pendingHash(selected.address);
  claimButton.disabled = querying || connecting || submitting || !selected?.allocation ||
    selected.claimed !== false || selected.address !== account || Boolean(pending);
  claimButton.textContent = pending ? '等待链上确认' : '领取 CCT';
  queryButton.disabled = querying || submitting;
  addressInput.disabled = submitting;
  connectButton.disabled = connecting || submitting;
  connectButton.textContent = account ? account.slice(0, 6) + '…' + account.slice(-4) : '连接钱包';
}

function showTransaction(hash) {
  txLink.hidden = !isTransactionHash(hash);
  if (txLink.hidden) txLink.removeAttribute('href');
  else txLink.href = explorer + '/tx/' + hash;
}

function pendingHash(address) {
  if (transactions.has(address)) return transactions.get(address);
  try {
    const hash = localStorage.getItem('cct-migration-pending:' + address);
    if (isTransactionHash(hash)) return hash;
  } catch {}
  return null;
}

function savePending(address, hash) {
  transactions.set(address, hash);
  try {
    const key = 'cct-migration-pending:' + address;
    if (hash) localStorage.setItem(key, hash);
    else localStorage.removeItem(key);
  } catch {}
}

async function fetchProofList() {
  const url = new URL('../proofs.json', import.meta.url);
  const response = await fetch(url, { signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error('领取名单暂时无法加载，请重试。');
  const items = await response.json();
  if (!items || typeof items !== 'object' || Array.isArray(items)) {
    throw new Error('领取名单格式有误。');
  }
  return new Map(Object.entries(items).map(([key, value]) => [key.toLowerCase(), value]));
}

async function allocationFor(address) {
  proofList ??= fetchProofList().catch((error) => {
    proofList = undefined;
    throw error;
  });
  const entries = await proofList;
  if (!entries.has(address)) return null;
  return validateAllocation(address, entries.get(address));
}

const walletRequest = (method, params = []) => provider.request({ method, params });

async function readChain(method, params) {
  if (provider) {
    try {
      if (BigInt(await walletRequest('eth_chainId')) === BigInt(chainId)) return await walletRequest(method, params);
    } catch {}
  }
  return readRpc(method, params);
}

function clearResult() {
  querySequence++;
  querying = false;
  selected = null;
  element('amount').textContent = '—';
  showTransaction(null);
}

async function lookup(value) {
  clearResult();
  const address = addressOf(value);
  if (!address) {
    status('请输入有效的钱包地址（0x 开头的 42 位地址）。', 'error');
    render();
    return;
  }
  const sequence = querySequence;
  querying = true;
  status('正在查询领取额度…');
  render();
  const pending = pendingHash(address);
  try {
    const allocation = await allocationFor(address);
    if (sequence !== querySequence) return;
    if (!allocation) {
      status('此地址没有迁移额度。');
      return;
    }
    selected = { address, allocation, claimed: null };
    element('amount').textContent = formatCCT(allocation.amount);
    status('已确认额度，正在查询链上领取状态…');
    if (pending) showTransaction(pending);
    const [hasClaimed, receipt] = await Promise.all([
      claimed(readChain, address),
      pending ? readChain('eth_getTransactionReceipt', [pending]).catch(() => null) : null,
    ]);
    if (receipt || hasClaimed) savePending(address, null);
    if (sequence !== querySequence) return;
    selected.claimed = hasClaimed;
    if (hasClaimed) status('此地址已在链上领取。', 'success');
    else if (pendingHash(address)) status('已有领取交易，等待确认。可点击查询刷新。');
    else if (receipt) status('先前的交易未成功领取，可以重试。', 'error');
    else if (account === address) status('可以领取。点击按钮后在钱包内确认。', 'success');
    else status('有迁移额度，请连接此地址的钱包领取。', 'success');
  } catch (error) {
    if (sequence === querySequence) status(walletError(error), 'error');
  } finally {
    if (sequence === querySequence) {
      querying = false;
      render();
    }
  }
}

async function setAccount(accounts) {
  account = addressOf(accounts?.[0]);
  if (submitting) return;
  if (account) {
    addressInput.value = account;
    await lookup(account);
  } else if (addressOf(addressInput.value)) {
    await lookup(addressInput.value);
  } else {
    render();
  }
}

function listenToWallet(wallet) {
  if (provider === wallet) return;
  provider = wallet;
  provider.on?.('accountsChanged', setAccount);
  provider.on?.('chainChanged', () => {
    if (!submitting && addressOf(addressInput.value)) void lookup(addressInput.value);
  });
  provider.on?.('disconnect', () => void setAccount([]));
}

async function connect() {
  const wallet = window.ethereum;
  if (!wallet?.request) {
    status('未检测到钱包。请在 QkPay 内置浏览器打开此页，或使用支持 QKI 的浏览器钱包。', 'error');
    return;
  }
  connecting = true;
  render();
  try {
    listenToWallet(wallet);
    await setAccount(await walletRequest('eth_requestAccounts'));
  } catch (error) {
    status(walletError(error), 'error');
  } finally {
    connecting = false;
    render();
  }
}

async function onQKI() {
  const actual = BigInt(await walletRequest('eth_chainId'));
  if (actual === BigInt(chainId)) return;
  try {
    await walletRequest('wallet_switchEthereumChain', [{ chainId: chainHex }]);
  } catch (error) {
    if (Number(error.code) !== 4902) throw error;
    await walletRequest('wallet_addEthereumChain', [{
      chainId: chainHex,
      chainName: 'QKI 主网',
      nativeCurrency: { name: 'QKI', symbol: 'QKI', decimals: 18 },
      rpcUrls: rpcURLs,
      blockExplorerUrls: [explorer],
    }]);
    if (BigInt(await walletRequest('eth_chainId')) !== BigInt(chainId)) {
      await walletRequest('wallet_switchEthereumChain', [{ chainId: chainHex }]);
    }
  }
  if (BigInt(await walletRequest('eth_chainId')) !== BigInt(chainId)) throw new Error('请把钱包切换到 QKI 主网。');
}

async function assertWallet(address) {
  const [accounts, chain] = await Promise.all([walletRequest('eth_accounts'), walletRequest('eth_chainId')]);
  if (addressOf(accounts?.[0]) !== address) throw new Error('钱包地址已切换，请重新查询。');
  if (BigInt(chain) !== BigInt(chainId)) throw new Error('请把钱包切换到 QKI 主网。');
}

async function submitClaim() {
  if (claimButton.disabled) return;
  const { address, allocation } = selected;
  submitting = true;
  render();
  showTransaction(null);
  try {
    await onQKI();
    await assertWallet(address);
    if (await claimed(walletRequest, address)) {
      selected.claimed = true;
      status('此地址已在链上领取。', 'success');
      return;
    }
    const tx = claimTransaction(address, allocation);
    status('正在模拟链上领取…');
    await walletRequest('eth_call', [tx, 'latest']);
    await assertWallet(address);
    status('请在钱包内确认领取交易。');
    const hash = await walletRequest('eth_sendTransaction', [tx]);
    if (!isTransactionHash(hash)) throw new Error('钱包未返回有效交易哈希，请检查钱包的交易记录。');
    savePending(address, hash);
    showTransaction(hash);
    status('交易已提交，正在等待链上确认。');
    for (let attempt = 0; attempt < 16; attempt++) {
      const receipt = await readRpc('eth_getTransactionReceipt', [hash]).catch(() => null);
      if (receipt && (receipt.status === '0x1' || receipt.status === '0x0')) {
        savePending(address, null);
        if (receipt.status === '0x1') {
          selected.claimed = true;
          status('领取成功，交易已确认。', 'success');
        } else {
          status('交易已上链，但领取失败。', 'error');
        }
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 3500));
    }
    status('交易已提交，仍在等待确认。可点击查询刷新。');
  } catch (error) {
    status(walletError(error), 'error');
  } finally {
    submitting = false;
    render();
  }
}

element('lookup').addEventListener('submit', (event) => {
  event.preventDefault();
  void lookup(addressInput.value);
});
addressInput.addEventListener('input', () => {
  clearResult();
  status('输入地址，或连接钱包自动查询。');
  render();
});
connectButton.addEventListener('click', connect);
claimButton.addEventListener('click', submitClaim);

if (window.ethereum?.request) {
  listenToWallet(window.ethereum);
  void walletRequest('eth_accounts').then((accounts) => {
    if (addressOf(accounts?.[0]) && !addressInput.value) return setAccount(accounts);
  }).catch(() => {});
}
