/** Google's free-tier terms make this necessary wherever a fan's text may go to Gemini (SPEC 3.10). */
export function AiNotice({ id, what }: { id: string; what: 'Messages' | 'Questions' }) {
  return (
    <p id={id} className="muted">
      Don’t share personal details. {what} are checked by Google’s AI, may be read by people and
      may be used to improve Google’s products.
    </p>
  );
}
