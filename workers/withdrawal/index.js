import {
  HDNodeWallet,
  getAddress,
  Wallet,
  JsonRpcProvider,
  formatEther
} from "ethers";

const HARDENED = 0x80000000;
const CHAIN_ID = 56;

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8"
    }
  });
}

function constantTimeEqual(a, b) {
  if (
    typeof a !== "string" ||
    typeof b !== "string" ||
    a.length !== b.length
  ) return false;

  let diff = 0;

  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }

  return diff === 0;
}

function deriveWallet(xprv, index) {
  if (
    typeof xprv !== "string" ||
    !xprv.startsWith("xprv")
  ) {
    throw new Error("XPRV_SECRET_INVALID");
  }

  if (
    !Number.isSafeInteger(index) ||
    index < 0 ||
    index >= HARDENED
  ) {
    throw new Error("ADDRESS_INDEX_INVALID");
  }

  let accountNode =
    HDNodeWallet.fromExtendedKey(xprv);

  if (accountNode.depth === 0) {
    accountNode = accountNode
      .deriveChild(44 + HARDENED)
      .deriveChild(60 + HARDENED)
      .deriveChild(0 + HARDENED);
  }

  if (
    accountNode.depth !== 3 ||
    !accountNode.privateKey
  ) {
    throw new Error("XPRV_DEPTH_INVALID");
  }

  return accountNode
    .deriveChild(0)
    .deriveChild(index);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (
      request.method === "GET" &&
      url.pathname === "/health"
    ) {
      return json({
        ok: true,
        service: "nova-trade-withdrawal-engine",
        mode: "derive-only",
        chainId: CHAIN_ID
      });
    }
        if (
      request.method === "POST" &&
      url.pathname === "/v1/gas/health"
    ) {
      const configuredSecret = env.WITHDRAWAL_WORKER_SECRET;
      const suppliedSecret =
        request.headers.get("authorization") || "";

      if (
        !configuredSecret ||
        !constantTimeEqual(
          suppliedSecret,
          `Bearer ${configuredSecret}`
        )
      ) {
        return json({
          ok: false,
          error: "UNAUTHORIZED"
        }, 401);
      }

      if (!env.BNB_GAS_TREASURY_PRIVATE_KEY) {
        return json({
          ok: false,
          error: "GAS_TREASURY_KEY_MISSING"
        }, 503);
      }

      try {
        const provider = new JsonRpcProvider(
          env.BNB_RPC_URL ||
            "https://bsc-dataseed.binance.org",
          CHAIN_ID,
          { batchMaxCount: 1 }
        );

        const network = await provider.getNetwork();

        if (Number(network.chainId) !== CHAIN_ID) {
          return json({
            ok: false,
            error: "RPC_CHAIN_MISMATCH"
          }, 503);
        }

        const treasuryWallet = new Wallet(
          env.BNB_GAS_TREASURY_PRIVATE_KEY,
          provider
        );

        const [balance, feeData] = await Promise.all([
          provider.getBalance(treasuryWallet.address),
          provider.getFeeData()
        ]);

        return json({
          ok: true,
          mode: "gas-treasury-check",
          chainId: CHAIN_ID,
          treasuryAddress: treasuryWallet.address,
          balanceWei: balance.toString(),
          balanceBNB: formatEther(balance),
          gasPriceWei:
            feeData.gasPrice?.toString() || null
        });

      } catch (error) {
        return json({
          ok: false,
          error: "GAS_TREASURY_CHECK_FAILED",
          detail: String(
            error?.message || "Unknown error"
          ).slice(0, 180)
        }, 502);
      }
        }

    if (
      request.method !== "POST" ||
      url.pathname !== "/v1/derive/verify"
    ) {
      return json({
        ok: false,
        error: "NOT_FOUND"
      }, 404);
    }

    const configuredSecret =
      env.WITHDRAWAL_WORKER_SECRET;

    const suppliedSecret =
      request.headers.get("authorization") || "";

    if (
      !configuredSecret ||
      !constantTimeEqual(
        suppliedSecret,
        `Bearer ${configuredSecret}`
      )
    ) {
      return json({
        ok: false,
        error: "UNAUTHORIZED"
      }, 401);
    }

    if (!env.BNB_ACCOUNT_XPRV) {
      return json({
        ok: false,
        error: "WORKER_SECRET_MISSING"
      }, 503);
    }

    let body;

    try {
      const raw = await request.text();

      if (raw.length > 4096) {
        return json({
          ok: false,
          error: "REQUEST_TOO_LARGE"
        }, 413);
      }

      body = JSON.parse(raw);
    } catch {
      return json({
        ok: false,
        error: "INVALID_JSON"
      }, 400);
    }

    try {
      const index = body?.index;

      const expectedAddress =
        getAddress(body?.expectedAddress || "");

      const wallet = deriveWallet(
        env.BNB_ACCOUNT_XPRV,
        index
      );

      if (wallet.address !== expectedAddress) {
        return json({
          ok: false,
          verified: false,
          error: "DERIVED_ADDRESS_MISMATCH"
        }, 409);
      }

      return json({
        ok: true,
        verified: true,
        chainId: CHAIN_ID,
        index,
        derivationPath:
          `m/44'/60'/0'/0/${index}`,
        address: wallet.address
      });

    } catch (error) {
      const code = String(error?.message || "");

      const allowed = new Set([
        "XPRV_SECRET_INVALID",
        "ADDRESS_INDEX_INVALID",
        "XPRV_DEPTH_INVALID",
        "invalid address"
      ]);

      return json({
        ok: false,
        error: allowed.has(code)
          ? code
          : "DERIVATION_FAILED"
      }, 400);
    }
  }
};
