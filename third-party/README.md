# Upstream redistribution notices

The [notice builder](../scripts/notices.ts) normally reads the installed package's license and notices. These exact ONNX Runtime releases in the [dependency lock](../pnpm-lock.yaml) omit the license text from their npm packages. Keep the upstream documents unmodified. Review the new sources and hashes whenever either package changes.

| Shipped package | Attribution source |
| --- | --- |
| `lucide@0.468.0` | The [Stratos icon paths](../apps/web/src/rush/stratos/icons.json) were copied from this version of Lucide. Its [upstream license](https://github.com/lucide-icons/lucide/blob/0.468.0/LICENSE) has a different copyright notice from the installed `lucide-react` package. Both ship in the web and desktop catalogs. |
| `onnxruntime-common@1.21.0` | Microsoft ONNX Runtime [v1.21.0 license](https://github.com/microsoft/onnxruntime/blob/e0b66cad282043d4377cea5269083f17771b6dfc/LICENSE), identical to the file below |
| `onnxruntime-web@1.22.0-dev.20250409-89f8206ba4` | Microsoft ONNX Runtime [license](https://github.com/microsoft/onnxruntime/blob/89f8206ba4f1c22c39e0297fb55272e8ce8cd7d0/LICENSE) and [third-party notices](https://github.com/microsoft/onnxruntime/blob/89f8206ba4f1c22c39e0297fb55272e8ce8cd7d0/ThirdPartyNotices.txt) at the build revision. The common library at this revision uses the same license. |

Verify the files from the repository root with `sha256sum third-party/lucide/LICENSE third-party/onnxruntime/LICENSE third-party/onnxruntime/ThirdPartyNotices.txt`.

```text
1e7290b35280a048667bbf0ebabac1c7fd52a75300e8b2946ac165715997f2bc  third-party/lucide/LICENSE
2f07c72751aed99790b8a4869cf2311df85a860b22ded05fa22803587a48922c  third-party/onnxruntime/LICENSE
e9e90971a8e75a9a8ac0c6412e29c1202d079998389915aa485f46c816c3b4cc  third-party/onnxruntime/ThirdPartyNotices.txt
```

These documents apply to the named upstream materials. Hive itself is under the [Apache License 2.0](../LICENSE). Optional speech models are downloaded separately and keep their own terms.
