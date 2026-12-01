import hashlib
import re
from typing import List, Dict, Any, Optional
import numpy as np
import faiss

from backend.app.data_cleaner import CleanedRequirement


class EmbeddingsVectorStore:
    """
    Modular Embeddings & FAISS Vector Database layer.
    Primary encoder: SentenceTransformers ('all-MiniLM-L6-v2').
    Fallback encoder: Deterministic 384-dim n-gram feature projection (for offline/sandboxed execution).
    Vector store: FAISS IndexFlatIP on L2-normalized vectors (cosine similarity).
    """

    def __init__(self, model_name: str = "all-MiniLM-L6-v2", dim: int = 384):
        self.model_name = model_name
        self.dim = dim
        self._st_model = None
        self._st_attempted = False
        self.encoder_backend = "initializing"
        self.indices: Dict[str, faiss.IndexFlatIP] = {}
        self.metadata_store: Dict[str, List[CleanedRequirement]] = {}

    def _get_st_model(self):
        if not self._st_attempted:
            self._st_attempted = True
            try:
                from sentence_transformers import SentenceTransformer
                try:
                    # Prefer locally cached weights to prevent network stalls on every request
                    self._st_model = SentenceTransformer(self.model_name, local_files_only=True)
                except Exception:
                    self._st_model = SentenceTransformer(self.model_name)
                self.encoder_backend = f"sentence-transformers ({self.model_name})"
            except Exception as exc:
                print(f"[EmbeddingsVectorStore] SentenceTransformer unavailable ({exc}); using offline deterministic dense projection.")
                self._st_model = None
                self.encoder_backend = "offline-dense-projection-384d"
        return self._st_model

    def encode(self, texts: List[str]) -> np.ndarray:
        if not texts:
            return np.zeros((0, self.dim), dtype=np.float32)

        model = self._get_st_model()
        if model is not None:
            try:
                vecs = model.encode(texts, convert_to_numpy=True, normalize_embeddings=True)
                return np.asarray(vecs, dtype=np.float32)
            except Exception as exc:
                print(f"[EmbeddingsVectorStore] ST encode failed ({exc}), falling back to deterministic dense projection.")
                self.encoder_backend = "offline-dense-projection-384d"

        return self._deterministic_dense_encode(texts)

    def _deterministic_dense_encode(self, texts: List[str]) -> np.ndarray:
        """
        Produces deterministic 384-d L2-normalized dense embeddings combining word tokens and character 3-grams.
        Guarantees offline reliability without external model downloads.
        """
        mat = np.zeros((len(texts), self.dim), dtype=np.float32)
        for row_idx, text in enumerate(texts):
            lower = text.lower()
            words = re.findall(r"[a-z0-9_]+", lower)
            # Word features (higher weight)
            for w in words:
                h = int(hashlib.md5(w.encode("utf-8")).hexdigest()[:8], 16)
                idx = h % self.dim
                sign = 1.0 if (h >> 8) % 2 == 0 else -1.0
                mat[row_idx, idx] += sign * 2.0
            # Character 3-grams for morphological similarity
            padded = f" {lower} "
            for i in range(max(0, len(padded) - 2)):
                tri = padded[i:i + 3]
                h = int(hashlib.md5(tri.encode("utf-8")).hexdigest()[:8], 16)
                idx = h % self.dim
                mat[row_idx, idx] += 0.5

        norms = np.linalg.norm(mat, axis=1, keepdims=True)
        norms[norms == 0] = 1.0
        return (mat / norms).astype(np.float32)

    def build_index(self, doc_id: str, requirements: List[CleanedRequirement]) -> int:
        """Generates embeddings and populates a FAISS vector index for the document requirements."""
        if not requirements:
            self.indices.pop(doc_id, None)
            self.metadata_store[doc_id] = []
            return 0

        texts = [req.clean_text for req in requirements]
        embeddings = self.encode(texts)

        # Ensure L2 normalization for cosine similarity via Inner Product
        faiss.normalize_L2(embeddings)
        index = faiss.IndexFlatIP(embeddings.shape[1])
        index.add(embeddings)

        self.indices[doc_id] = index
        self.metadata_store[doc_id] = list(requirements)
        return index.ntotal

    def retrieve(self, doc_id: str, query_text: str, top_k: int = 5) -> List[Dict[str, Any]]:
        """Retrieves the top-k most semantically relevant requirement chunks from FAISS."""
        index = self.indices.get(doc_id)
        reqs = self.metadata_store.get(doc_id, [])
        if index is None or not reqs:
            return []

        k = min(top_k, len(reqs))
        q_vec = self.encode([query_text])
        faiss.normalize_L2(q_vec)

        scores, indices = index.search(q_vec, k)
        results: List[Dict[str, Any]] = []
        for score, idx in zip(scores[0], indices[0]):
            if idx < 0 or idx >= len(reqs):
                continue
            req = reqs[idx]
            results.append({
                "req_id": req.req_id,
                "source_file": req.source_file,
                "location": req.location,
                "clean_text": req.clean_text,
                "importance_score": req.importance_score,
                "is_ambiguous": req.is_ambiguous,
                "ambiguity_reason": req.ambiguity_reason,
                "score": round(float(score), 4),
            })
        return results

    def identify_important_requirements(self, doc_id: str) -> List[CleanedRequirement]:
        """
        Automatically identifies and orders requirements by importance combining
        normative/constraint signals with FAISS corpus centrality.
        """
        reqs = self.metadata_store.get(doc_id, [])
        if not reqs:
            return []

        index = self.indices.get(doc_id)
        if index is not None and len(reqs) > 1:
            try:
                vecs = self.encode([r.clean_text for r in reqs])
                faiss.normalize_L2(vecs)
                centroid = np.mean(vecs, axis=0, keepdims=True).astype(np.float32)
                faiss.normalize_L2(centroid)
                sims = (vecs @ centroid.T).flatten()
                for req, sim in zip(reqs, sims):
                    # Combine rule-based normative score with semantic centrality
                    req.importance_score = round(min(1.0, max(0.1, 0.75 * req.importance_score + 0.25 * max(0.0, float(sim)))), 2)
            except Exception:
                pass

        return sorted(reqs, key=lambda r: r.importance_score, reverse=True)


embeddings_store = EmbeddingsVectorStore()
