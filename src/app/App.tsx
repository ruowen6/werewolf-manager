import { RouterProvider } from 'react-router-dom';

import type { RoomGateway } from '../domain/rooms/gateway';
import { createBrowserRoomGateway } from './browser-room-gateway';
import { RoomGatewayProvider } from './RoomGatewayProvider';
import { router } from './router';

const browserRoomGateway = createBrowserRoomGateway();

interface AppProps {
  gateway?: RoomGateway;
  appRouter?: typeof router;
}

export function App({
  gateway = browserRoomGateway,
  appRouter = router,
}: AppProps) {
  return (
    <RoomGatewayProvider gateway={gateway}>
      <RouterProvider router={appRouter} />
    </RoomGatewayProvider>
  );
}
