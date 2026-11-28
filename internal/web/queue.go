package web

import "slices"

// queuePayload is the session_queue frame: the prompts waiting behind a
// session's running turn, in the order they will run.
type queuePayload struct {
	SessionID string   `json:"session_id"`
	Queued    []string `json:"queued"`
}

// refreshSessionQueue reads one session's queue and publishes it when it
// differs from the list last published for the session. A prompt that
// joins the queue of a busy session raises no workspace event, so the
// routes that can queue work and the event pump both call this, and the
// dedupe keeps the frame rare. The read and the publish happen under
// queueMu, so two refreshes cannot publish an older queue after a newer
// one. The startup seed records the sessions that already existed, so
// their first event publishes nothing while the queue is unchanged; a
// session the seed never saw always publishes, since its snapshot may
// hold a queue the gateway never published.
func (g *Gateway) refreshSessionQueue(sessionID string) {
	g.queueMu.Lock()
	defer g.queueMu.Unlock()
	queued := g.queuedPrompts(sessionID)
	if last, ok := g.queues[sessionID]; ok && slices.Equal(last, queued) {
		return
	}
	g.queues[sessionID] = queued
	g.hub.publishSessionJSON(sessionID, frameSessionQueue, queuePayload{
		SessionID: sessionID,
		Queued:    queued,
	})
}

// queuedPrompts reads one session's queue as a never-nil slice: the
// frontend's schema reads a null array as a contract break.
func (g *Gateway) queuedPrompts(sessionID string) []string {
	queued := g.ws.AgentQueuedPromptsList(sessionID)
	if queued == nil {
		return []string{}
	}
	return queued
}

// forgetSessionQueue drops a deleted session's last queue, so a later
// session that reuses the id starts from a clean slate.
func (g *Gateway) forgetSessionQueue(sessionID string) {
	g.queueMu.Lock()
	defer g.queueMu.Unlock()
	delete(g.queues, sessionID)
}
