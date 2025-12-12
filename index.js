const express = require("express");
const cors = require("cors");
const Stripe = require("stripe");

// ====== CONFIG ======
const PORT = process.env.PORT || 3000;
const STRIPE_SECRET_KEY = process.env.STRIPE_SECRET_KEY;
const STRIPE_WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET; // você vai preencher depois

if (!STRIPE_SECRET_KEY) {
  throw new Error("Faltou STRIPE_SECRET_KEY nas variáveis de ambiente.");
}

const stripe = Stripe(STRIPE_SECRET_KEY);
const app = express();

// CORS (em produção você pode travar pro seu domínio)
app.use(cors());

// Rotas JSON (IMPORTANTE: webhook usa raw, então esta linha tem que vir ANTES das rotas normais, mas NÃO antes do webhook)
app.use("/health", express.json());

// ====== HEALTH CHECK ======
app.get("/health", (req, res) => res.json({ ok: true }));

// ====== CRIAR PAGAMENTO CARTÃO (PaymentIntent p/ app) ======
app.post("/create-card-intent", express.json(), async (req, res) => {
  try {
    const { amountReais, orderId, customer } = req.body;

    // amount em centavos (BRL)
    const amount = Math.round(Number(amountReais) * 100);
    if (!amount || amount < 100) {
      return res.status(400).json({ error: "amountReais inválido (mínimo R$ 1,00)." });
    }

    // PaymentIntent para cartão (o app vai confirmar via Stripe RN)
    const intent = await stripe.paymentIntents.create({
      amount,
      currency: "brl",
      payment_method_types: ["card"],
      metadata: {
        orderId: orderId || "",
        customerCpf: customer?.cpf || "",
        customerName: customer?.fullName || ""
      }
    });

    res.json({ clientSecret: intent.client_secret });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ====== CRIAR PAGAMENTO PIX (retorna QR + copia-e-cola) ======
app.post("/create-pix-intent", express.json(), async (req, res) => {
  try {
    const { amountReais, orderId, customer } = req.body;

    const amount = Math.round(Number(amountReais) * 100);
    if (!amount || amount < 100) {
      return res.status(400).json({ error: "amountReais inválido (mínimo R$ 1,00)." });
    }

    // PaymentIntent Pix: o Stripe vai devolver "next_action" com QR/código Pix
    const intent = await stripe.paymentIntents.create({
      amount,
      currency: "brl",
      payment_method_types: ["pix"],
      metadata: {
        orderId: orderId || "",
        customerCpf: customer?.cpf || "",
        customerName: customer?.fullName || ""
      }
    });

    // Nem sempre vem imediatamente, mas na prática costuma vir em next_action
    const next = intent.next_action || {};
    const pix = next.pix_display_qr_code || {};

    res.json({
      paymentIntentId: intent.id,
      status: intent.status,
      // dados pra tela Pix
      qrCodeUrl: pix.qr_code_url || null,
      pixCopyPaste: pix.data || null, // "copia e cola"
      expiresAt: pix.expires_at || null
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ====== CONSULTAR STATUS (pra sua tela Pix ficar atualizando) ======
app.get("/payment-status/:id", async (req, res) => {
  try {
    const intent = await stripe.paymentIntents.retrieve(req.params.id);
    res.json({ id: intent.id, status: intent.status });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ====== WEBHOOK (confirmação oficial) ======
// Webhooks são recomendados pra eventos assíncronos, tipo Pix confirmar depois.  [oai_citation:2‡Documentação Stripe](https://docs.stripe.com/webhooks?utm_source=chatgpt.com)
app.post("/webhook", express.raw({ type: "application/json" }), (req, res) => {
  try {
    if (!STRIPE_WEBHOOK_SECRET) {
      return res.status(400).send("Faltou STRIPE_WEBHOOK_SECRET.");
    }

    const sig = req.headers["stripe-signature"];
    const event = stripe.webhooks.constructEvent(req.body, sig, STRIPE_WEBHOOK_SECRET);

    // Exemplo: pagamento confirmado
    if (event.type === "payment_intent.succeeded") {
      const intent = event.data.object;
      console.log("✅ payment_intent.succeeded:", intent.id, intent.metadata);
      // Aqui é onde você “libera” o pedido / separa o café / emite NF etc.
    }

    if (event.type === "payment_intent.payment_failed") {
      const intent = event.data.object;
      console.log("❌ payment_intent.payment_failed:", intent.id);
    }

    res.json({ received: true });
  } catch (err) {
    console.error("Webhook error:", err.message);
    res.status(400).send(`Webhook Error: ${err.message}`);
  }
});

app.listen(PORT, () => console.log("Server running on port", PORT));