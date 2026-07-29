// routes/feedback.js — public in-house feedback board (Nolt-lite): anyone
// can suggest an idea and upvote/downvote others' ideas, one vote per
// anon_id (feedback_votes.value is +1 or -1; net score = SUM(value)).
//
// Every new suggestion lands as status='pending' and is invisible to this
// router's own GET until an admin approves it (see routes/admin.js's
// /api/admin/feedback endpoints) -- profanity/clarity moderation happens
// there, not here. Voting is restricted to already-approved suggestions
// for the same reason: nothing pending should be votable, since the only
// way to know a pending id even exists is to have just submitted it.
const express = require("express");
const supabase = require("../lib/supabaseClient");
const { feedbackSubmitLimiter, feedbackVoteLimiter } = require("../lib/rateLimiters");

const router = express.Router();

const MAX_TEXT_LENGTH = 300;

// Fetching every vote row and tallying in JS (rather than a DB-side
// aggregate) is fine at this app's scale -- see fetchAllEvents in
// admin.js for what happens when that assumption gets pushed past a
// Supabase project's row cap; this board is nowhere near that volume.
router.get("/api/feedback", async (req, res) => {
  try {
    const anonId = (req.query.anonId || "").trim();

    const { data: suggestions, error: suggestionsError } = await supabase
      .from("feedback_suggestions")
      .select("id, text, created_at")
      .eq("status", "approved")
      .order("created_at", { ascending: false })
      .limit(500);
    if (suggestionsError) throw suggestionsError;

    const { data: votes, error: votesError } = await supabase
      .from("feedback_votes")
      .select("suggestion_id, anon_id, value");
    if (votesError) throw votesError;

    const scores = new Map();
    const myVotes = new Map();
    for (const v of votes || []) {
      scores.set(v.suggestion_id, (scores.get(v.suggestion_id) || 0) + v.value);
      if (anonId && v.anon_id === anonId) myVotes.set(v.suggestion_id, v.value);
    }

    const result = (suggestions || [])
      .map((s) => ({
        id: s.id,
        text: s.text,
        createdAt: s.created_at,
        votes: scores.get(s.id) || 0,
        myVote: myVotes.get(s.id) || 0, // 1 (upvoted), -1 (downvoted), 0 (no vote)
      }))
      .sort((a, b) => b.votes - a.votes || new Date(b.createdAt) - new Date(a.createdAt));

    res.json({ suggestions: result });
  } catch (err) {
    console.error("Error in GET /api/feedback:", err);
    res.status(500).json({ error: "Failed to load feedback" });
  }
});

router.post("/api/feedback", feedbackSubmitLimiter, async (req, res) => {
  try {
    const anonId = (req.body?.anonId || "").trim();
    const text = (req.body?.text || "").trim();
    if (!anonId) return res.status(400).json({ error: "anonId is required" });
    if (!text) return res.status(400).json({ error: "text is required" });
    if (text.length > MAX_TEXT_LENGTH) {
      return res.status(400).json({ error: `Keep it under ${MAX_TEXT_LENGTH} characters` });
    }

    const { error } = await supabase
      .from("feedback_suggestions")
      .insert({ anon_id: anonId, text, status: "pending" });
    if (error) throw error;

    res.status(201).json({ submitted: true });
  } catch (err) {
    console.error("Error in POST /api/feedback:", err);
    res.status(500).json({ error: "Failed to submit feedback" });
  }
});

// Body: { anonId, value: 1 | -1 }. Same value as the existing vote un-votes
// (toggle off); the opposite value switches it; no existing vote inserts
// one. Returns the caller's resulting vote (1, -1, or 0 for "no vote").
router.post("/api/feedback/:id/vote", feedbackVoteLimiter, async (req, res) => {
  try {
    const suggestionId = Number(req.params.id);
    const anonId = (req.body?.anonId || "").trim();
    const value = req.body?.value === -1 ? -1 : 1;
    if (!anonId) return res.status(400).json({ error: "anonId is required" });
    if (!Number.isInteger(suggestionId)) return res.status(400).json({ error: "Invalid suggestion id" });

    const { data: suggestion, error: suggestionError } = await supabase
      .from("feedback_suggestions")
      .select("id, status")
      .eq("id", suggestionId)
      .maybeSingle();
    if (suggestionError) throw suggestionError;
    if (!suggestion || suggestion.status !== "approved") {
      return res.status(404).json({ error: "Suggestion not found" });
    }

    const { data: existing, error: existingError } = await supabase
      .from("feedback_votes")
      .select("id, value")
      .eq("suggestion_id", suggestionId)
      .eq("anon_id", anonId)
      .maybeSingle();
    if (existingError) throw existingError;

    if (existing && existing.value === value) {
      const { error: deleteError } = await supabase.from("feedback_votes").delete().eq("id", existing.id);
      if (deleteError) throw deleteError;
      return res.json({ myVote: 0 });
    }

    if (existing) {
      const { error: updateError } = await supabase
        .from("feedback_votes")
        .update({ value })
        .eq("id", existing.id);
      if (updateError) throw updateError;
      return res.json({ myVote: value });
    }

    const { error: insertError } = await supabase
      .from("feedback_votes")
      .insert({ suggestion_id: suggestionId, anon_id: anonId, value });
    if (insertError) throw insertError;
    res.status(201).json({ myVote: value });
  } catch (err) {
    console.error("Error in POST /api/feedback/:id/vote:", err);
    res.status(500).json({ error: "Failed to record vote" });
  }
});

module.exports = router;
