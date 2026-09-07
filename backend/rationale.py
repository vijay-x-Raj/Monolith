import os
from openai import OpenAI
from pydantic import BaseModel

_client = None

def get_openai_client():
    global _client
    api_key = os.environ.get("OPENAI_API_KEY")
    if not api_key:
        return None
    if _client is None:
        try:
            _client = OpenAI(api_key=api_key)
        except Exception:
            _client = None
    return _client

def generate_rationale(query_text: str, match_text: str) -> str:
    """
    Generates a human-readable rationale for why two text chunks are similar.
    """
    client = get_openai_client()
    if not client:
        return "Both documents discuss related concepts and share similar vocabulary."

    prompt = f"""
    You are an expert research assistant. Briefly explain in one clear, concise sentence why these two document excerpts are semantically related or discuss similar topics. 
    Focus on the shared concepts.
    
    Excerpt A: "{query_text[:500]}"
    Excerpt B: "{match_text[:500]}"
    
    Rationale (1 sentence):
    """
    
    try:
        response = client.chat.completions.create(
            model="gpt-3.5-turbo",
            messages=[
                {"role": "system", "content": "You are a concise research assistant."},
                {"role": "user", "content": prompt}
            ],
            max_tokens=60,
            temperature=0.3
        )
        return response.choices[0].message.content.strip().strip('"')
    except Exception as e:
        print(f"Error generating rationale: {e}")
        return "Both documents appear to cover overlapping topics."
