# Living Scene (React)

캐릭터(사람·강아지·고양이)가 방 안의 물건과 상호작용하고, 터미널 작업 상태를 보여주는 움직이는 배경화면입니다.

- 외부 라이브러리 없음. 캔버스 하나로 그림 (스프라이트는 코드에 내장)
- 테마: `office`(사람 10명) / `dog`(강아지 10마리) / `cat`(고양이 10마리)
- 터미널: `term-1` ~ `term-10` 이 캐릭터 한 명(마리)씩에 연결

## 파일

| 파일 | 설명 |
|---|---|
| `src/scene-engine.js` | 엔진 (ES 모듈) |
| `src/scene-engine.d.ts` | 엔진 타입 |
| `src/LivingScene.tsx` | React 컴포넌트 (TypeScript) |
| `src/LivingScene.jsx` | React 컴포넌트 (JavaScript 프로젝트용, 둘 중 하나만 쓰세요) |
| `src/index.ts` | 내보내기 모음 |
| `example/App.tsx` | 사용 예시 |
| `example/standalone.html` | React 없이 바로 확인 (로컬 서버로 열기, `#dog` `#cat` `#office`) |
| `assets/` | 강아지·고양이 스프라이트 시트 원본 (엔진에는 이미 들어 있음, 참고용) |

`src` 폴더를 프로젝트의 `src/components/living-scene` 같은 곳에 복사하면 됩니다.

## 사용법

```tsx
import { useRef } from 'react';
import { LivingScene, type LivingSceneHandle } from './components/living-scene';

export function Wallpaper() {
  const scene = useRef<LivingSceneHandle>(null);

  // 터미널 상태가 바뀔 때마다
  // scene.current?.postEvent({ agentId: 'term-1', status: 'running', title: 'npm test', progress: 0.4 });

  return (
    <div style={{ width: '100%', height: '100vh' }}>   {/* 부모 크기를 꽉 채움 */}
      <LivingScene ref={scene} theme="dog" time="auto" onUpdate={(agents) => console.log(agents)} />
    </div>
  );
}
```

### Props

| prop | 타입 | 기본값 | 설명 |
|---|---|---|---|
| `theme` | `'office' \| 'dog' \| 'cat'` | 필수 | 바꾸면 방을 새로 만듦 |
| `demo` | `boolean` | `false` | 상태를 자동으로 돌려보는 데모 |
| `time` | `'auto' \| 'day' \| 'night'` | `'auto'` | auto = 실제 시각 기준 낮/밤 |
| `showSlots` | `boolean` | `false` | 디버그용 상호작용 자리 표시 |
| `onUpdate` | `(agents) => void` | - | 0.5초마다 캐릭터 상태 목록 |

### ref 메서드

- `postEvent({ agentId, status, title?, progress? })`
  - `status`: `queued`(대기열) · `running`(실행 중) · `waiting_input`(입력 필요) · `success`(완료) · `failed`(실패) · `idle`(상태 해제)
  - 처음 호출하면 데모 모드는 자동으로 꺼집니다.
- `agents()`: 현재 캐릭터 목록

### 상태별 행동

| 상태 | 사람 | 강아지 | 고양이 |
|---|---|---|---|
| running | 자기 책상에서 코딩 | 공놀이·볼풀·터그·터널·허들 | 장난감 사냥·스크래처·캣휠·터널 |
| failed | 책상에서 머리 감싸기 | 사물함·방석에서 잠 | 방석·해먹·박스에서 잠 |
| queued | 커피·간식·소파 등 | 장난감 씹기·햇빛·소파 | 창밖 구경·캣타워·캣워크 |
| waiting_input | 제자리에서 손 흔들기 | 짖기 | 제자리 대기 |
| success | 기뻐하고 다시 자유 행동 | 신나게 짖기 | 자유 행동 |

## 주의

- 브라우저 전용입니다. Next.js 라면 `'use client'` 를 붙이거나 `dynamic(() => import(...), { ssr: false })` 로 불러오세요. (엔진은 `useEffect` 안에서만 실행되므로 import 자체는 안전합니다.)
- 캔버스는 부모 요소 크기를 따라가므로 부모에 높이를 꼭 주세요.
- 사람(사무실) 캐릭터는 아직 2D 스프라이트입니다. 강아지·고양이만 2.5D 로 바뀌어 있습니다.
