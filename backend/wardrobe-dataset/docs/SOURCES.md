# Dataset discovery and licensing (15 November 2026)

Searched before generating anything, as the brief requires. The test for reuse: the images may be used
**commercially** in a product (the mirror), and the rights to the **photos themselves** are clear, not only a
licence on the dataset's packaging. This is a summary of public licence pages, not legal advice.

| Source | What it is | Licence found | Decision |
|---|---|---|---|
| DeepFashion, DeepFashion-MultiModal (CUHK MMLab) | ~800k fashion photos, mostly on models | Release agreement: non-commercial research only; no redistribution; derived data also non-commercial | **Not used** |
| Fashion Product Images (Kaggle, paramaggarwal), and its Hugging Face copies (Marqo/KAGL, ceyda/fashion-products-small) | ~44k retail catalogue photos with attributes | Copies are tagged MIT, but the uploader states they don't own the data, the photos come from a retailer's catalogue, and the original Kaggle licence page could not be confirmed | **Not used** until the photo rights are confirmed |
| Fashion-1K (Hugging Face) | 1,000 flat-lay / ghost-mannequin images | Tagged "openrail" (a model licence); image ownership and origin not stated | **Not used** until verified |
| LAION-RVS-Fashion, MV-Fashion, virtual-try-on sets (VITON-HD style) | Fashion retrieval / try-on research sets | CC BY-NC or research-only | **Not used** |
| Fashion-MNIST | 28×28 greyscale thumbnails | MIT | **Not useful** (too small, no colour) |
| Existing Kyra `wardrobe/` folder (77 photos, 212 outfit collages) | Product photos already in the project | Origin and rights unknown | **Imported, flagged** `commercial_usage_verified: false`, `source: "kyra-existing"`; excluded from `verifiedOnly` queries until someone confirms the rights |
| Monk Skin Tone Scale (Ellis Monk, Google) | 10 skin-tone swatches | CC BY 4.0 | **Used** in `config/mst.json`, with attribution |

**Result:** no open source passes the commercial test for garment photos, so every catalogue garment is
**synthetic**, generated with the project's configured image model. Generated images are recorded with
`source: "synthetic"`, their prompt and model. Their commercial status follows the image provider's terms of
use for outputs (at the time of writing, OpenAI assigns output rights to the customer); recheck the terms
that apply to your account before release.

**Attribution required for the skin scale:** Monk, E. (2019). *Monk Skin Tone Scale*. skintone.google. Licensed
under CC BY 4.0.

## Sources consulted

- DeepFashion project and release agreement: https://mmlab.ie.cuhk.edu.hk/projects/DeepFashion.html,
  https://mmlab.ie.cuhk.edu.hk/projects/DeepFashion/DeepFashionAgreement.pdf
- Fashion Product Images: https://www.kaggle.com/datasets/paramaggarwal/fashion-product-images-dataset,
  https://huggingface.co/datasets/ceyda/fashion-products-small
- Fashion-1K: https://huggingface.co/datasets/Humanbased-AI/Fashion-1K
- LAION-RVS-Fashion: https://huggingface.co/datasets/Slep/LAION-RVS-Fashion
- Monk Skin Tone Scale: https://en.wikipedia.org/wiki/Monk_Skin_Tone_Scale (swatches and licence), skintone.google
