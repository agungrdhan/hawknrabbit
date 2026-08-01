# Good Accumulation Detection Rules for Crypto Trading Agent

## Overview
This document defines the criteria for identifying tokens (especially Solana meme coins / low-cap tokens) that are in a **good accumulation phase**. The goal is to detect quiet buying by smart money and organic demand *before* a potential pump.

A token is considered in **good accumulation** when price is relatively quiet or slowly drifting lower/sideways, while demand is quietly building underneath.

---

## Core Definition
Good accumulation occurs when:
- Price is consolidating or making higher lows after a significant dump
- Holders, unique buyers, and net buy pressure are increasing
- Whales / smart money are accumulating without aggressive dumping
- Liquidity remains stable

The agent should only flag a token when **multiple signals** align (confluence), not based on a single metric.

---

## Key Detection Signals

### 1. Price Behavior
- Price is consolidating in a range or forming higher lows
- Price is near a recent local bottom after a meaningful dump
- No aggressive series of lower lows
- Preferred duration: several hours to 1–2 days of consolidation

### 2. Holder Growth (High Importance)
- Steady increase in unique holders
- New wallets entering while price remains relatively flat or slightly down
- Healthy holder distribution (not extremely concentrated)

### 3. Volume & Transaction Quality
- Healthy and rising volume (neither dead nor extreme wash-trading levels)
- Buy volume > Sell volume (positive net buy pressure)
- Increasing number of transactions
- Rising number of unique buyers
- Volume-to-holder ratio appears organic (high volume + almost no new holders = suspicious)

### 4. Whale / Smart Money Behavior
- Larger wallets or labeled smart money wallets are accumulating
- Whales buying in multiple smaller clips (avoiding large single market buys that spike price)
- Top holders are not actively dumping
- Preferably tokens moving off exchanges into private wallets (when trackable)

### 5. Liquidity & Market Structure
- Liquidity is stable or slowly increasing
- No major liquidity removal
- Market cap ideally in a high-upside range (example: $300k – $5M for Solana memes)

---

## Strong Confirmation Conditions
Flag as **High Confidence Accumulation** when most of the following occur together:

- Holders increasing
- Unique buyers increasing
- Net buy volume positive
- Price consolidating or making higher lows
- Whales / smart money accumulating
- Liquidity stable

---

## Red Flags (Reject or Heavily Penalize)
The agent should reject or heavily downscore a token if any of these appear:

- Sudden massive volume with almost zero new holders (likely wash trading)
- Significant selling from top wallets
- Liquidity being pulled
- Price making consistent lower lows while volume dies
- Extreme concentration (one or few wallets control excessive supply)
- Trading dominated by bot-looking wallets
- Sharp distribution after a brief accumulation attempt

---

## Example Rule Set for Agent

```text
Flag token as "Good Accumulation" only if ALL of the following are true:

1. Price is consolidating or making higher lows after a dump
2. Unique holders are increasing
3. Number of unique buyers is rising
4. Net buy volume is positive
5. No significant selling from top wallets
6. Liquidity is stable or increasing

Optional high-confidence filter:
- At least 4 out of the 6 core conditions above are strongly met